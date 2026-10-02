import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/alerts.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/offline_queue.dart';
import 'package:smart_care_flutter/core/session.dart';
import 'package:smart_care_flutter/dashboard/branch/branch_shell.dart';
import 'package:smart_care_flutter/dashboard/branch/branch_stock_screen.dart';
import 'package:smart_care_flutter/dashboard/branch/branch_transfers_screen.dart';
import 'package:smart_care_flutter/dashboard/firm/firm_data.dart';
import 'package:smart_care_flutter/dashboard/firm/tabs/onsite_tab.dart';
import 'package:smart_care_flutter/theme/app_theme.dart';
import 'package:smart_care_flutter/theme/ph_icons.dart';
import 'package:smart_care_flutter/widgets/common.dart';

typedef Call = ({String method, String path, String query, Map<String, dynamic> body});

/// A fake server: records every request and answers from a path -> body table.
class FakeApi {
  final calls = <Call>[];
  final _routes = <String, ({int status, Object body})>{};

  void on(String path, Object body, {int status = 200}) => _routes[path] = (status: status, body: body);

  Iterable<Call> to(String method, String path) => calls.where((c) => c.method == method && c.path == path);

  Future<http.Response> handle(http.Request req) async {
    calls.add((method: req.method, path: req.url.path, query: req.url.query, body: req.body.isEmpty ? <String, dynamic>{} : Map<String, dynamic>.from(jsonDecode(req.body) as Map)));
    final route = _routes[req.url.path];
    return http.Response(jsonEncode(route?.body ?? {'success': true}), route?.status ?? 200, headers: {'content-type': 'application/json'});
  }

  Future<T> run<T>(Future<T> Function() body) => http.runWithClient(body, () => MockClient(handle));
}

AppSession sessionFor(String role, {String? branchId, String? branchName, List<String>? permissions}) => AppSession()
  ..api.token = 't'
  ..user = UserSession(id: 'u1', name: 'Test user', role: role, branchId: branchId, branchName: branchName, permissions: permissions);

Future<void> settle(WidgetTester tester) async {
  await tester.pump(const Duration(milliseconds: 50));
  await tester.pump(const Duration(milliseconds: 400));
}

Future<void> pumpApp(WidgetTester tester, AppSession session, Widget home, {FirmData? data}) async {
  SharedPreferences.setMockInitialValues({});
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
        if (data != null) ChangeNotifierProvider<FirmData>.value(value: data),
      ],
      child: MaterialApp(theme: AppTheme.dark, home: home),
    ),
  );
  await settle(tester);
}

Map<String, dynamic> job(String id, String status, {String? branchId, String? branchName, String? engineerId, String? engineerName, Map<String, dynamic>? fulfilledBy}) => {
  '_id': id,
  'ticketId': 'OS-$id',
  'status': status,
  'branchId': ?branchId,
  'branchName': ?branchName,
  'assignedEngineerId': ?engineerId,
  'assignedEngineerName': engineerName ?? 'Unassigned',
  'fulfilledBy': ?fulfilledBy,
  'customerDetails': {'name': 'Customer $id', 'phone': '9000000000'},
};

void main() {
  group('FirmData: what each role loads', () {
    test('a service center manager loads only its jobs and engineers', () async {
      final api = FakeApi()
        ..on('/api/on-site/requests', [job('1', 'open')])
        ..on('/api/firm-admin/engineers', [
          {'_id': 'e1', 'name': 'Ravi'},
        ]);
      await api.run(() async {
        final data = FirmData(sessionFor('branchManager', branchId: 'b1', branchName: 'Lucknow'), employeeMode: false, branchMode: true);
        await data.fetchAll();
        expect(api.calls.map((c) => c.path).toSet(), {'/api/on-site/requests', '/api/firm-admin/engineers'});
        expect(data.onSiteRequests, hasLength(1));
        expect(data.engineers, hasLength(1));
        expect(data.branches, isEmpty);
        expect(data.errors, isEmpty);
      });
    });

    test('the firm loads its service centers alongside everything else', () async {
      final api = FakeApi()
        ..on('/api/on-site/branches/options', {
          'branches': [
            {'id': 'b1', 'name': 'Lucknow', 'status': 'active'},
            {'id': 'b2', 'name': 'Delhi', 'status': 'active'},
          ],
          'suggestions': [],
        });
      await api.run(() async {
        final data = FirmData(sessionFor('firmAdmin'), employeeMode: false);
        await data.fetchAll();
        expect(api.to('GET', '/api/on-site/branches/options'), hasLength(1));
        expect(data.branches.map((b) => b['name']), ['Lucknow', 'Delhi']);
        expect(data.errors, isEmpty);
      });
    });

    test('an employee without the on-site module never asks for centers', () async {
      final api = FakeApi();
      await api.run(() async {
        final data = FirmData(sessionFor('employee', permissions: ['rma']), employeeMode: true);
        await data.fetchAll();
        expect(api.to('GET', '/api/on-site/branches/options'), isEmpty);
        expect(data.branches, isEmpty);
      });
    });

    test('an answer that is not a list of centers leaves the list empty instead of failing', () async {
      final api = FakeApi()..on('/api/on-site/branches/options', <dynamic>[]);
      await api.run(() async {
        final data = FirmData(sessionFor('firmAdmin'), employeeMode: false);
        await data.fetchAll();
        expect(data.branches, isEmpty);
        expect(data.errors.containsKey('branches'), isFalse);
      });
    });

    test('a failing centers lookup is reported on its own and does not blank the rest', () async {
      final api = FakeApi()
        ..on('/api/on-site/branches/options', {'error': 'nope'}, status: 500)
        ..on('/api/on-site/requests', [job('1', 'open')]);
      await api.run(() async {
        final data = FirmData(sessionFor('firmAdmin'), employeeMode: false);
        await data.fetchAll();
        expect(data.errors.keys, ['branches']);
        expect(data.errorSummary, "Couldn't load service centers.");
        expect(data.onSiteRequests, hasLength(1));
      });
    });
  });

  group('BranchStockScreen', () {
    late FakeApi api;

    setUp(() {
      api = FakeApi()
        ..on('/api/on-site/branch-stock/parts', {
          'parts': [
            {'id': 'p1', 'name': 'Capacitor', 'sku': 'CAP-1', 'goodQty': 1, 'faultyQty': 2, 'lowStockAt': 3, 'lowStock': true},
            {'id': 'p2', 'name': 'Fan motor', 'goodQty': 6, 'faultyQty': 0},
          ],
        })
        ..on('/api/on-site/branch-stock/units', {
          'units': [
            {'_id': 'u1', 'serialNumber': 'SN-100', 'productName': 'Inverter', 'modelNo': 'X1', 'status': 'available', 'addedAt': '2026-09-01T00:00:00.000Z'},
            {'_id': 'u2', 'serialNumber': 'SN-200', 'productName': 'Inverter', 'status': 'faulty', 'faultyFromTicket': 'OS-2026-0007'},
          ],
        })
        ..on('/api/on-site/branch-stock/movements', {
          'movements': [
            {'_id': 'm1', 'type': 'received_from_firm', 'name': 'Capacitor', 'goodDelta': 5, 'note': 'BT-2026-0001', 'byName': 'Asha', 'createdAt': '2026-09-02T00:00:00.000Z'},
            {'_id': 'm2', 'type': 'faulty_collected', 'name': 'Fan motor', 'goodDelta': 0, 'faultyDelta': 1, 'ticketId': 'OS-2026-0007', 'createdAt': '2026-09-03T00:00:00.000Z'},
          ],
        });
    });

    Finder inFilterChips(int which, String label) => find.descendant(of: find.byType(FilterChips).at(which), matching: find.text(label));

    testWidgets('a center manager sees its own shelf with no center id in the requests', (tester) async {
      await api.run(() async {
        await pumpApp(tester, sessionFor('branchManager', branchId: 'b1', branchName: 'Lucknow'), const BranchStockScreen());

        expect(api.calls.where((c) => c.method == 'GET'), hasLength(3));
        for (final c in api.calls) {
          expect(c.query.contains('branchId'), isFalse, reason: '${c.path} must not carry a center id for the center\'s own manager');
        }
        expect(api.to('GET', '/api/on-site/branch-stock/movements').single.query, contains('limit=100'));

        expect(find.text('Service center stock'), findsOneWidget);
        expect(find.text('Capacitor'), findsOneWidget);
        expect(find.text('Fan motor'), findsOneWidget);
        expect(find.text('Low stock'), findsOneWidget, reason: 'only the part under its warning level');
        expect(find.text('6 good'), findsWidgets);
        expect(find.text('2 to return'), findsOneWidget, reason: 'faulty parts waiting to go back to the firm');
        expect(find.text('1 good · 2 faulty'), findsOneWidget);
      });
    });

    testWidgets('firm staff look at one center: every request carries its id and the title names it', (tester) async {
      await api.run(() async {
        await pumpApp(tester, sessionFor('firmAdmin'), const BranchStockScreen(branchId: 'b1', branchName: 'Lucknow'));

        for (final c in api.calls.where((c) => c.method == 'GET')) {
          expect(c.query, contains('branchId=b1'), reason: c.path);
        }
        expect(find.text('Lucknow'), findsOneWidget);
        expect(find.text('Capacitor'), findsOneWidget);
      });
    });

    testWidgets('units: serial rows, a note for a dead unit, and a status filter', (tester) async {
      await api.run(() async {
        await pumpApp(tester, sessionFor('branchManager', branchId: 'b1', branchName: 'Lucknow'), const BranchStockScreen());
        await tester.tap(inFilterChips(0, 'Units'));
        await settle(tester);

        expect(find.text('SN-100'), findsOneWidget);
        expect(find.text('SN-200'), findsOneWidget);
        expect(find.text('Dead unit from OS-2026-0007'), findsOneWidget);

        await tester.tap(inFilterChips(1, 'Faulty'));
        await settle(tester);
        expect(find.text('SN-200'), findsOneWidget);
        expect(find.text('SN-100'), findsNothing);
      });
    });

    testWidgets('history lists each change with its type, size and ticket', (tester) async {
      await api.run(() async {
        await pumpApp(tester, sessionFor('branchManager', branchId: 'b1', branchName: 'Lucknow'), const BranchStockScreen());
        await tester.tap(inFilterChips(0, 'History'));
        await settle(tester);

        expect(find.text('Received from firm'), findsOneWidget);
        expect(find.text('+5 good · BT-2026-0001'), findsOneWidget);
        expect(find.text('Faulty part collected'), findsOneWidget);
        expect(find.text('+1 faulty'), findsOneWidget);
        expect(find.text('OS-2026-0007'), findsOneWidget);
        expect(find.byType(FloatingActionButton), findsNothing, reason: 'history is read-only');
      });
    });

    testWidgets('a section that fails says so without hiding the others', (tester) async {
      api.on('/api/on-site/branch-stock/units', {'error': 'Units are unavailable'}, status: 500);
      await api.run(() async {
        await pumpApp(tester, sessionFor('branchManager', branchId: 'b1', branchName: 'Lucknow'), const BranchStockScreen());
        expect(find.text('Capacitor'), findsOneWidget);

        await tester.tap(inFilterChips(0, 'Units'));
        await settle(tester);
        expect(find.textContaining('Units are unavailable'), findsOneWidget);
        expect(find.text('SN-100'), findsNothing);
      });
    });

    testWidgets('adding a part sends only what was typed, with no center id for the center\'s manager', (tester) async {
      await api.run(() async {
        await pumpApp(tester, sessionFor('branchManager', branchId: 'b1', branchName: 'Lucknow'), const BranchStockScreen());
        await tester.tap(find.byType(FloatingActionButton));
        await settle(tester);

        // 0 is the screen's search box; the sheet's fields follow it.
        await tester.enterText(find.byType(TextField).at(1), 'Relay');
        await tester.enterText(find.byType(TextField).at(2), '4');
        await tester.tap(find.text('Add'));
        await settle(tester);

        final post = api.to('POST', '/api/on-site/branch-stock/parts').single;
        expect(post.body, {'name': 'Relay', 'goodQty': 4});
        expect(api.to('GET', '/api/on-site/branch-stock/parts'), hasLength(2), reason: 'the list reloads after a change');
      });
    });

    testWidgets('the firm adding a part to a center names the center', (tester) async {
      await api.run(() async {
        await pumpApp(tester, sessionFor('firmAdmin'), const BranchStockScreen(branchId: 'b1', branchName: 'Lucknow'));
        await tester.tap(find.byType(FloatingActionButton));
        await settle(tester);
        await tester.enterText(find.byType(TextField).at(1), 'Relay');
        await tester.enterText(find.byType(TextField).at(3), '2');
        await tester.enterText(find.byType(TextField).at(4), 'RLY-9');
        await tester.tap(find.text('Add'));
        await settle(tester);

        expect(api.to('POST', '/api/on-site/branch-stock/parts').single.body, {'branchId': 'b1', 'name': 'Relay', 'faultyQty': 2, 'sku': 'RLY-9'});
      });
    });

    testWidgets('adjusting stock sends the signed change and the reason', (tester) async {
      await api.run(() async {
        await pumpApp(tester, sessionFor('branchManager', branchId: 'b1', branchName: 'Lucknow'), const BranchStockScreen());
        await tester.tap(find.text('Capacitor'));
        await settle(tester);
        await tester.tap(find.text('Adjust stock'));
        await settle(tester);

        await tester.tap(find.text('Mark some good as faulty'));
        await tester.pump();
        await tester.enterText(find.byType(TextField).at(1), '2');
        await tester.enterText(find.byType(TextField).at(2), 'Burnt on test');
        await tester.tap(find.text('Adjust'));
        await settle(tester);

        final post = api.to('POST', '/api/on-site/branch-stock/parts/p1/adjust').single;
        expect(post.body, {'goodDelta': -2, 'faultyDelta': 2, 'note': 'Burnt on test'});
      });
    });

    testWidgets('a zero quantity is refused without calling the server', (tester) async {
      await api.run(() async {
        await pumpApp(tester, sessionFor('branchManager', branchId: 'b1', branchName: 'Lucknow'), const BranchStockScreen());
        await tester.tap(find.text('Capacitor'));
        await settle(tester);
        await tester.tap(find.text('Adjust stock'));
        await settle(tester);
        await tester.enterText(find.byType(TextField).at(1), '0');
        await tester.enterText(find.byType(TextField).at(2), 'Oops');
        await tester.tap(find.text('Adjust'));
        await settle(tester);

        expect(api.to('POST', '/api/on-site/branch-stock/parts/p1/adjust'), isEmpty);
      });
    });

    testWidgets('the truck button opens the transfers for the same center', (tester) async {
      await api.run(() async {
        await pumpApp(tester, sessionFor('firmAdmin'), const BranchStockScreen(branchId: 'b1', branchName: 'Lucknow'));
        await tester.tap(find.byIcon(PhosphorIconsRegular.truck));
        await settle(tester);

        expect(find.text('Transfers'), findsOneWidget);
        expect(api.to('GET', '/api/on-site/transfers').single.query, contains('branchId=b1'));
      });
    });
  });

  group('BranchTransfersScreen', () {
    late FakeApi api;

    Map<String, dynamic> transfer(String id, String no, String direction, String status, {List<Map<String, dynamic>>? items}) => {
      '_id': id,
      'transferNo': no,
      'direction': direction,
      'status': status,
      'branchId': 'b1',
      'branchName': 'Lucknow',
      'createdByName': 'Asha',
      'createdAt': '2026-09-10T00:00:00.000Z',
      'items': items ??
          [
            {'kind': 'unit', 'name': 'Inverter', 'serialNumber': 'SN-100', 'quantity': 1},
            {'kind': 'part', 'name': 'Capacitor', 'quantity': 4, 'condition': 'good'},
          ],
    };

    setUp(() {
      api = FakeApi()
        ..on('/api/on-site/transfers', {
          'transfers': [
            transfer('t1', 'BT-2026-0001', 'to_branch', 'in_transit'),
            transfer('t2', 'BT-2026-0002', 'to_firm', 'in_transit', items: [
              {'kind': 'part', 'name': 'Fan motor', 'quantity': 2, 'condition': 'faulty'},
            ]),
            transfer('t3', 'BT-2026-0003', 'to_firm', 'received'),
          ],
        });
    });

    testWidgets('a center sees "Send to firm" and is asked to confirm only what the firm sent', (tester) async {
      await api.run(() async {
        await pumpApp(tester, sessionFor('branchManager', branchId: 'b1', branchName: 'Lucknow'), const BranchTransfersScreen());

        expect(find.text('Send to firm'), findsOneWidget);
        expect(find.text('BT-2026-0001'), findsOneWidget);
        expect(find.text('Firm → Lucknow · 1 unit (Inverter · SN-100), Capacitor ×4'), findsOneWidget);
        expect(find.text('Lucknow → Firm · Fan motor ×2 (faulty)'), findsOneWidget);
        expect(find.text('Confirm receipt'), findsOneWidget, reason: 'only the parcel on its way to the center');
        expect(find.text('All (3)'), findsOneWidget);
        expect(find.text('In transit (2)'), findsOneWidget);
      });
    });

    testWidgets('the firm sees "Send to center" and is asked to confirm what centers sent back', (tester) async {
      await api.run(() async {
        await pumpApp(tester, sessionFor('firmAdmin'), const BranchTransfersScreen());

        expect(find.text('Send to center'), findsOneWidget);
        expect(find.text('Confirm receipt'), findsOneWidget, reason: 'only the parcel on its way back to the firm');
      });
    });

    testWidgets('the status chips narrow the list', (tester) async {
      await api.run(() async {
        await pumpApp(tester, sessionFor('firmAdmin'), const BranchTransfersScreen());
        await tester.tap(find.descendant(of: find.byType(FilterChips), matching: find.text('Received')));
        await settle(tester);

        expect(find.text('BT-2026-0003'), findsOneWidget);
        expect(find.text('BT-2026-0001'), findsNothing);
        expect(find.text('BT-2026-0002'), findsNothing);

        final cancelled = find.descendant(of: find.byType(FilterChips), matching: find.text('Cancelled'));
        await tester.drag(find.byType(FilterChips), const Offset(-300, 0));
        await tester.pump();
        await tester.tap(cancelled);
        await settle(tester);
        expect(find.text('No transfers in this state.'), findsOneWidget);
      });
    });

    testWidgets('a center can confirm a parcel from the firm but not call it off', (tester) async {
      await api.run(() async {
        await pumpApp(tester, sessionFor('branchManager', branchId: 'b1', branchName: 'Lucknow'), const BranchTransfersScreen());
        await tester.tap(find.text('BT-2026-0001'));
        await settle(tester);

        expect(find.text('WHAT IS IN IT'), findsOneWidget);
        expect(find.text('Inverter · SN-100'), findsOneWidget);
        expect(find.text('Capacitor ×4'), findsOneWidget);
        expect(find.text('Mark received'), findsOneWidget);
        expect(find.text('Cancel transfer'), findsNothing);

        await tester.tap(find.text('Mark received'));
        await settle(tester);
        await tester.enterText(find.byType(TextField).last, 'All there');
        await tester.tap(find.text('Mark received'));
        await settle(tester);

        final post = api.to('POST', '/api/on-site/transfers/t1/receive').single;
        expect(post.body, {'note': 'All there'});
        expect(api.to('GET', '/api/on-site/transfers'), hasLength(2), reason: 'the list reloads');
      });
    });

    testWidgets('a center can call off what it sent to the firm but not confirm it', (tester) async {
      await api.run(() async {
        await pumpApp(tester, sessionFor('branchManager', branchId: 'b1', branchName: 'Lucknow'), const BranchTransfersScreen());
        await tester.tap(find.text('BT-2026-0002'));
        await settle(tester);

        expect(find.text('Cancel transfer'), findsOneWidget);
        expect(find.text('Mark received'), findsNothing);
        expect(find.text('Fan motor ×2 (faulty)'), findsOneWidget);
      });
    });

    testWidgets('the firm can confirm or cancel either way, and cancelling needs a reason', (tester) async {
      await api.run(() async {
        await pumpApp(tester, sessionFor('firmAdmin'), const BranchTransfersScreen());
        await tester.tap(find.text('BT-2026-0001'));
        await settle(tester);
        expect(find.text('Mark received'), findsOneWidget);
        expect(find.text('Cancel transfer'), findsOneWidget);

        await tester.tap(find.text('Cancel transfer'));
        await settle(tester);
        // Submitting without a reason does nothing.
        await tester.tap(find.text('Cancel transfer'));
        await settle(tester);
        expect(api.to('POST', '/api/on-site/transfers/t1/cancel'), isEmpty);
        expect(find.text('Reason is required.'), findsOneWidget);

        await tester.enterText(find.byType(TextField).last, 'Wrong center');
        await tester.tap(find.text('Cancel transfer'));
        await settle(tester);
        expect(api.to('POST', '/api/on-site/transfers/t1/cancel').single.body, {'reason': 'Wrong center'});
      });
    });

    testWidgets('a finished transfer offers no actions', (tester) async {
      await api.run(() async {
        await pumpApp(tester, sessionFor('firmAdmin'), const BranchTransfersScreen());
        await tester.tap(find.text('BT-2026-0003'));
        await settle(tester);

        expect(find.text('Mark received'), findsNothing);
        expect(find.text('Cancel transfer'), findsNothing);
      });
    });

    testWidgets('with nothing sent yet it says so', (tester) async {
      api.on('/api/on-site/transfers', {'transfers': []});
      await api.run(() async {
        await pumpApp(tester, sessionFor('firmAdmin'), const BranchTransfersScreen());
        expect(find.text('No transfers yet.'), findsOneWidget);
      });
    });

    testWidgets('firm staff viewing one center ask for that center\'s transfers only', (tester) async {
      await api.run(() async {
        await pumpApp(tester, sessionFor('firmAdmin'), const BranchTransfersScreen(branchId: 'b1', branchName: 'Lucknow'));
        expect(api.to('GET', '/api/on-site/transfers').single.query, contains('branchId=b1'));
        expect(find.text('Lucknow'), findsOneWidget);
      });
    });

    testWidgets('a center composing a transfer to the firm loads only its own shelf and sends part ids', (tester) async {
      api
        ..on('/api/on-site/branch-stock/units', {
          'units': [
            {'_id': 'u2', 'serialNumber': 'SN-200', 'productName': 'Inverter', 'status': 'faulty'},
            {'_id': 'u3', 'serialNumber': 'SN-300', 'productName': 'Inverter', 'status': 'used'},
          ],
        })
        ..on('/api/on-site/branch-stock/parts', {
          'parts': [
            {'id': 'p1', 'name': 'Capacitor', 'goodQty': 1, 'faultyQty': 2},
          ],
        });
      await api.run(() async {
        await pumpApp(tester, sessionFor('branchManager', branchId: 'b1', branchName: 'Lucknow'), const TransferComposeScreen());

        expect(api.to('GET', '/api/on-site/transfers/firm-stock'), isEmpty);
        expect(find.text('SN-200'), findsOneWidget, reason: 'a dead unit can go back');
        expect(find.text('SN-300'), findsNothing, reason: 'a unit already handed to a customer cannot');

        await tester.tap(find.byType(CheckboxListTile));
        await tester.pump();

        await tester.tap(find.text('Add a part'));
        await settle(tester);
        await tester.enterText(find.byType(TextField).last, '2');
        await tester.tap(find.text('Add'));
        await settle(tester);
        expect(find.text('Capacitor ×2 (faulty)'), findsOneWidget);

        await tester.ensureVisible(find.widgetWithText(ScButton, 'Send to firm'));
        await tester.tap(find.widgetWithText(ScButton, 'Send to firm'));
        await settle(tester);

        final post = api.to('POST', '/api/on-site/transfers').single;
        expect(post.body, {
          'unitIds': ['u2'],
          'parts': [
            {'partId': 'p1', 'quantity': 2, 'condition': 'faulty'},
          ],
        });
      });
    });

    testWidgets('the firm composing a transfer must pick a center first', (tester) async {
      api
        ..on('/api/on-site/transfers/firm-stock', {
          'units': [
            {'_id': 'r1', 'serialNumber': 'RS-1', 'productName': 'Inverter'},
          ],
        })
        ..on('/api/on-site/branches/options', {
          'branches': [
            {'id': 'b1', 'name': 'Lucknow', 'status': 'active'},
          ],
        });
      await api.run(() async {
        await pumpApp(tester, sessionFor('firmAdmin'), const TransferComposeScreen());

        expect(find.text('Choose a service center'), findsOneWidget);
        await tester.tap(find.byType(CheckboxListTile));
        await tester.pump();
        await tester.ensureVisible(find.widgetWithText(ScButton, 'Send to center'));
        await tester.tap(find.widgetWithText(ScButton, 'Send to center'));
        await settle(tester);
        expect(api.to('POST', '/api/on-site/transfers'), isEmpty, reason: 'no center chosen yet');

        await tester.ensureVisible(find.text('Choose a service center'));
        await tester.tap(find.text('Choose a service center'));
        await settle(tester);
        await tester.tap(find.textContaining('Lucknow').last);
        await settle(tester);

        await tester.ensureVisible(find.widgetWithText(ScButton, 'Send to center'));
        await tester.tap(find.widgetWithText(ScButton, 'Send to center'));
        await settle(tester);
        expect(api.to('POST', '/api/on-site/transfers').single.body, {'branchId': 'b1', 'unitIds': ['r1'], 'parts': <dynamic>[]});
      });
    });
  });

  group('OnsiteTab: grouped by center and engineer', () {
    FirmData firmData(AppSession s, {bool branchMode = false, List<Map<String, dynamic>> branches = const []}) {
      final d = FirmData(s, employeeMode: false, branchMode: branchMode)
        ..loading = false
        ..branches = branches
        ..onSiteRequests = [
          job('1', 'assigned', branchId: 'b1', branchName: 'Lucknow', engineerId: 'e1', engineerName: 'Ravi'),
          job('2', 'closed', branchId: 'b1', branchName: 'Lucknow', engineerId: 'e9', engineerName: 'Someone else', fulfilledBy: {'branchId': 'b1', 'branchName': 'Lucknow', 'engineerId': 'e1', 'engineerName': 'Ravi'}),
          job('3', 'assigned', branchId: 'b1', branchName: 'Lucknow', engineerId: 'e2', engineerName: 'Asha'),
          job('4', 'assigned', engineerId: 'e7', engineerName: 'Firm engineer'),
          job('5', 'open'),
        ];
      return d;
    }

    testWidgets('the firm can filter by center and regroup the list', (tester) async {
      final session = sessionFor('firmAdmin');
      final data = firmData(session, branches: [
        {'id': 'b1', 'name': 'Lucknow', 'status': 'active'},
      ]);
      await FakeApi().run(() async {
        await pumpApp(tester, session, const OnsiteTab(), data: data);

        expect(find.text('All centers'), findsOneWidget);
        expect(find.text("Firm's own"), findsOneWidget);
        expect(find.descendant(of: find.byType(FilterChips).at(1), matching: find.text('Lucknow')), findsOneWidget);
        expect(find.text('By center'), findsOneWidget);
        for (final n in ['OS-1', 'OS-2', 'OS-3', 'OS-4', 'OS-5']) {
          expect(find.text(n), findsOneWidget);
        }

        await tester.tap(find.text("Firm's own"));
        await tester.pump();
        expect(find.text('OS-4'), findsOneWidget);
        expect(find.text('OS-5'), findsOneWidget);
        expect(find.text('OS-1'), findsNothing);

        await tester.tap(find.descendant(of: find.byType(FilterChips).at(1), matching: find.text('Lucknow')));
        await tester.pump();
        expect(find.text('OS-1'), findsOneWidget);
        expect(find.text('OS-3'), findsOneWidget);
        expect(find.text('OS-4'), findsNothing);

        await tester.tap(find.text('All centers'));
        await tester.tap(find.text('By center'));
        await tester.pump();
        // Center -> engineer headings, and a closed job is filed under whoever fulfilled it.
        expect(find.text('Lucknow'), findsNWidgets(2), reason: 'the filter chip and the group heading');
        expect(find.text('Firm (own engineers)'), findsOneWidget);
        expect(find.text('Not assigned yet'), findsOneWidget);
        expect(find.text('Ravi'), findsOneWidget);
        expect(find.text('Asha'), findsOneWidget);
        expect(find.text('Someone else'), findsNothing, reason: 'the closed job belongs to Ravi, who fulfilled it');
        expect(find.text('1 open · 1 closed'), findsOneWidget, reason: 'Ravi: one running, one done');
        expect(find.text('2 open · 1 closed'), findsOneWidget, reason: 'the Lucknow heading counts both engineers');
      });
    });

    testWidgets('folding a center hides its engineers and jobs', (tester) async {
      final session = sessionFor('firmAdmin');
      final data = firmData(session, branches: [
        {'id': 'b1', 'name': 'Lucknow', 'status': 'active'},
      ]);
      await FakeApi().run(() async {
        await pumpApp(tester, session, const OnsiteTab(), data: data);
        await tester.tap(find.text('By center'));
        await tester.pump();
        expect(find.text('OS-1'), findsOneWidget);

        // The chip comes first on screen, the heading after it.
        await tester.tap(find.text('Lucknow').last);
        await tester.pump();
        expect(find.text('OS-1'), findsNothing);
        expect(find.text('Ravi'), findsNothing);
        expect(find.text('OS-4'), findsOneWidget, reason: 'other groups stay open');

        await tester.tap(find.text('Lucknow').last);
        await tester.pump();
        expect(find.text('OS-1'), findsOneWidget);
      });
    });

    testWidgets('a firm with no centers and no routed jobs keeps the plain list', (tester) async {
      final session = sessionFor('firmAdmin');
      final data = FirmData(session, employeeMode: false)
        ..loading = false
        ..onSiteRequests = [job('4', 'assigned', engineerId: 'e7', engineerName: 'Firm engineer')];
      await FakeApi().run(() async {
        await pumpApp(tester, session, const OnsiteTab(), data: data);
        expect(find.text('All centers'), findsNothing);
        expect(find.text('By center'), findsNothing);
        expect(find.text('OS-4'), findsOneWidget);
      });
    });

    testWidgets('a center manager groups by engineer only, with no center heading or filter', (tester) async {
      final session = sessionFor('branchManager', branchId: 'b1', branchName: 'Lucknow');
      final data = firmData(session, branchMode: true)
        ..onSiteRequests = [
          job('1', 'assigned', branchId: 'b1', branchName: 'Lucknow', engineerId: 'e1', engineerName: 'Ravi'),
          job('3', 'assigned', branchId: 'b1', branchName: 'Lucknow', engineerId: 'e2', engineerName: 'Asha'),
        ];
      await FakeApi().run(() async {
        await pumpApp(tester, session, const OnsiteTab(), data: data);

        expect(find.text('All centers'), findsNothing);
        expect(find.text('By engineer'), findsOneWidget);
        expect(find.text('Ravi'), findsOneWidget, reason: 'only the row, no headings yet');
        await tester.tap(find.text('By engineer'));
        await tester.pump();

        expect(find.text('Ravi'), findsNWidgets(2), reason: 'a heading and the job under it');
        expect(find.text('Asha'), findsNWidgets(2));
        expect(find.text('Lucknow'), findsNothing, reason: 'a center manager only has their own center');
        expect(find.text('OS-1'), findsOneWidget);
        expect(find.text('OS-3'), findsOneWidget);
      });
    });

    testWidgets('a closed job names who fulfilled it on its row', (tester) async {
      final session = sessionFor('firmAdmin');
      final data = firmData(session, branches: [
        {'id': 'b1', 'name': 'Lucknow', 'status': 'active'},
      ]);
      await FakeApi().run(() async {
        await pumpApp(tester, session, const OnsiteTab(), data: data);
        // Job 1 is held by Ravi; job 2 is closed, filed under Ravi who did it, not the engineer now on the record.
        expect(find.text('Ravi · Lucknow'), findsNWidgets(2));
        expect(find.textContaining('Someone else'), findsNothing);
      });
    });
  });

  group('BranchShell: a service center manager\'s app', () {
    testWidgets('lands on Today with the center\'s numbers and nudges for incoming parcels and low stock', (tester) async {
      final api = FakeApi()
        ..on('/api/on-site/requests', [
          job('1', 'open', branchId: 'b1', branchName: 'Lucknow'),
          job('2', 'doa', branchId: 'b1', branchName: 'Lucknow', engineerId: 'e1', engineerName: 'Ravi'),
          job('3', 'closed', branchId: 'b1', branchName: 'Lucknow', engineerId: 'e1', engineerName: 'Ravi'),
        ])
        ..on('/api/firm-admin/engineers', [
          {'_id': 'e1', 'name': 'Ravi'},
        ])
        ..on('/api/on-site/transfers', {
          'transfers': [
            {'_id': 't1', 'transferNo': 'BT-1', 'status': 'in_transit', 'direction': 'to_branch'},
          ],
        })
        ..on('/api/on-site/branch-stock/parts', {
          'parts': [
            {'id': 'p1', 'name': 'Capacitor', 'goodQty': 0, 'lowStock': true},
            {'id': 'p2', 'name': 'Fan motor', 'goodQty': 9},
          ],
        });
      await api.run(() async {
        await pumpApp(tester, sessionFor('branchManager', branchId: 'b1', branchName: 'Lucknow'), const BranchShell());
        await settle(tester);

        expect(api.calls.where((c) => c.method == 'GET').map((c) => c.path).toSet(), containsAll(['/api/on-site/requests', '/api/firm-admin/engineers']));
        expect(api.to('GET', '/api/on-site/branches/options'), isEmpty);
        expect(api.to('GET', '/api/employee/service-requests'), isEmpty, reason: 'a center manager never touches the firm\'s RMAs');

        expect(find.text('Lucknow'), findsWidgets);
        for (final label in ['Today', 'Tickets', 'Team', 'Stock', 'More']) {
          expect(find.text(label), findsWidgets, reason: label);
        }
        String kpi(String label) => (tester.widget<Text>(find.descendant(of: find.widgetWithText(KpiTile, label), matching: find.byWidgetPredicate((w) => w is Text && w.style?.fontSize == 26))).data)!;
        expect(kpi('OPEN TICKETS'), '2', reason: 'the open job and the DOA; the closed one is not open');
        expect(kpi('NOT ASSIGNED'), '1');
        expect(kpi('DOA REQUESTS'), '1');
        expect(find.textContaining('1 parcel is on the way from the firm'), findsOneWidget);
        expect(find.text('1 part is running low.'), findsOneWidget);
        expect(find.text('NEEDS YOUR ATTENTION'), findsOneWidget);
        expect(find.text('DOA decision'), findsOneWidget);
        expect(find.text('pick an engineer'), findsWidgets);
      });
    });

    testWidgets('the Stock and Tickets tabs are reachable from the bottom bar', (tester) async {
      final api = FakeApi()
        ..on('/api/on-site/requests', [job('1', 'open', branchId: 'b1', branchName: 'Lucknow')])
        ..on('/api/firm-admin/engineers', <dynamic>[])
        ..on('/api/on-site/transfers', {'transfers': []})
        ..on('/api/on-site/branch-stock/parts', {
          'parts': [
            {'id': 'p2', 'name': 'Fan motor', 'goodQty': 9},
          ],
        });
      await api.run(() async {
        await pumpApp(tester, sessionFor('branchManager', branchId: 'b1', branchName: 'Lucknow'), const BranchShell());
        await settle(tester);

        await tester.tap(find.text('Stock').last);
        await settle(tester);
        expect(find.text('Fan motor'), findsOneWidget);

        await tester.tap(find.text('Tickets').last);
        await settle(tester);
        expect(find.text('On-site service'), findsOneWidget);
        expect(find.text('OS-1'), findsWidgets);
      });
    });
  });
}
