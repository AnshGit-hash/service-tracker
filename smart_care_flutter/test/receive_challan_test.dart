import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/challan_view.dart';
import 'package:smart_care_flutter/core/offline_queue.dart';
import 'package:smart_care_flutter/core/session.dart';
import 'package:smart_care_flutter/dashboard/firm/firm_data.dart';
import 'package:smart_care_flutter/dashboard/firm/receive_challan_screen.dart';
import 'package:smart_care_flutter/dashboard/firm/tabs/challans_tab.dart';
import 'package:smart_care_flutter/theme/app_theme.dart';
import 'package:smart_care_flutter/theme/ph_icons.dart';
import 'package:smart_care_flutter/widgets/common.dart';

Map<String, dynamic> item(String serial, {String product = '4MP Camera', String customer = 'Meera', String rma = '2026-AAA111', bool received = false}) => {
      'serialNumber': serial,
      'productName': product,
      'modelNo': 'ZL-4MP',
      'customerName': customer,
      'rmaCode': rma,
      'received': received,
    };

Map<String, dynamic> challan(String id, String number, String status, String centre, List<Map<String, dynamic>> items) => {'_id': id, 'challanNumber': number, 'status': status, 'serviceCenterName': centre, 'items': items};

List<Map<String, dynamic>> firmChallans() => [
      challan('c1', 'CH-2026-0001', 'sent', 'Zoel Service Hub', [item('SN-A1'), item('SN-A2', received: true)]),
      challan('c2', 'CH-2026-0002', 'partially_received', 'Bravo Repairs', [item('SN-B1', product: 'NVR 8 Channel', customer: 'Arun', rma: '2026-BBB222'), item('SN-B2', product: 'NVR 8 Channel', customer: 'Arun', rma: '2026-BBB222')]),
      challan('c3', 'CH-2026-0003', 'open', 'Zoel Service Hub', [item('SN-C1')]),
      challan('c4', 'CH-2026-0004', 'fully_received', 'Zoel Service Hub', [item('SN-D1', received: true)]),
    ];

void main() {
  group('what can be received', () {
    test('only units still out on a sent challan, each carrying its challan', () {
      final units = receivableUnits(firmChallans());
      expect(units.map((u) => u['serialNumber']), ['SN-A1', 'SN-B1', 'SN-B2']);
      expect(units.first['challanNumber'], 'CH-2026-0001');
      expect(units.first['originChallanId'], 'c1');
      expect(units.first['serviceCenterName'], 'Zoel Service Hub');
      expect(receivableUnits(const []), isEmpty);
    });

    test('the challan id is read the way the rest of the app does (id before _id)', () {
      final units = receivableUnits([
        {'id': 'x1', '_id': 'y1', 'challanNumber': 'CH', 'status': 'sent', 'items': [item('S')]},
      ]);
      expect(units.single['originChallanId'], 'x1');
    });

    test('a unit is told apart by challan and serial', () {
      expect(receivableKey({'originChallanId': 'c1', 'serialNumber': 'S1'}), isNot(receivableKey({'originChallanId': 'c2', 'serialNumber': 'S1'})));
    });
  });

  group('searching', () {
    final unit = receivableUnits(firmChallans()).first;
    test('by challan number, serial number, product, RMA code, customer or service centre, any case', () {
      for (final q in ['ch-2026-0001', '0001', 'sn-a1', 'A1', 'camera', '2026-aaa', 'meera', 'zoel']) {
        expect(unitMatchesSearch(unit, q), isTrue, reason: q);
      }
      expect(unitMatchesSearch(unit, 'SN-B1'), isFalse);
      expect(unitMatchesSearch(unit, 'bravo'), isFalse);
    });
    test('every word must match, in any order', () {
      expect(unitMatchesSearch(unit, '0001 camera'), isTrue);
      expect(unitMatchesSearch(unit, 'camera 0001'), isTrue);
      expect(unitMatchesSearch(unit, '0001 nvr'), isFalse);
    });
    test('an empty search matches everything', () {
      expect(unitMatchesSearch(unit, ''), isTrue);
      expect(unitMatchesSearch(unit, '   '), isTrue);
    });
    test('characters that mean something elsewhere are just text', () {
      expect(unitMatchesSearch({'serialNumber': 'SN+1(a)'}, 'sn+1(a)'), isTrue);
      expect(unitMatchesSearch({'serialNumber': 'ABC'}, '.*'), isFalse);
    });
  });

  group('the receive screen', () {
    final posts = <Map<String, dynamic>>[];
    var receiveStatus = 200;
    var current = firmChallans();

    Future<void> withApi(Future<void> Function() body, {List<Map<String, dynamic>>? challans}) {
      posts.clear();
      receiveStatus = 200;
      current = challans ?? firmChallans();
      return http.runWithClient(body, () => MockClient((req) async {
            final json = {'content-type': 'application/json'};
            if (req.url.path == '/api/firm-admin/transport-challans/receive' && req.method == 'POST') {
              posts.add(Map<String, dynamic>.from(jsonDecode(req.body) as Map));
              return http.Response(jsonEncode(receiveStatus == 200 ? {'message': 'ok'} : {'error': 'Item SN-A1 was already received.'}), receiveStatus, headers: json);
            }
            if (req.url.path == '/api/firm-admin/transport-challans') return http.Response(jsonEncode(current), 200, headers: json);
            return http.Response(jsonEncode(<dynamic>[]), 200, headers: json);
          }));
    }

    Future<({AppSession session, List<bool?> popped})> open(WidgetTester tester, {String initialQuery = '', Future<String?> Function(BuildContext)? scan}) async {
      SharedPreferences.setMockInitialValues({});
      tester.view.physicalSize = const Size(1000, 6000);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      final session = AppSession()
        ..api.token = 't'
        ..user = UserSession(id: 'u1', name: 'Admin', role: 'firmAdmin');
      await session.queue.load('u1');
      final d = FirmData(session, employeeMode: false)..loading = false;
      final popped = <bool?>[];
      await tester.pumpWidget(
        MultiProvider(
          providers: [
            ChangeNotifierProvider<AppSession>.value(value: session),
            ChangeNotifierProvider<OfflineQueue>.value(value: session.queue),
            ChangeNotifierProvider<FirmData>.value(value: d),
          ],
          child: MaterialApp(
            theme: AppTheme.dark,
            home: Builder(builder: (context) => Scaffold(body: TextButton(onPressed: () async => popped.add(await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => ChangeNotifierProvider.value(value: d, child: ReceiveChallanScreen(challans: current, initialQuery: initialQuery, scan: scan ?? (_) async => null))))), child: const Text('open')))),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      return (session: session, popped: popped);
    }

    Finder search() => find.descendant(of: find.byType(ScSearchBar), matching: find.byType(TextField));
    Finder field(String label) => find.descendant(of: find.widgetWithText(ScField, label), matching: find.byType(TextField));
    Future<void> type(WidgetTester tester, String text) async {
      await tester.enterText(search(), text);
      await tester.pump();
    }

    testWidgets('lists what is pending under each challan, and nothing else', (tester) => withApi(() async {
          await open(tester);
          expect(find.text('3 units awaiting return'), findsOneWidget);
          expect(find.text('SN-A1'), findsOneWidget);
          expect(find.text('SN-B1'), findsOneWidget);
          expect(find.text('SN-B2'), findsOneWidget);
          expect(find.text('SN-A2'), findsNothing, reason: 'already received');
          expect(find.text('SN-C1'), findsNothing, reason: 'its challan is still open');
          expect(find.text('SN-D1'), findsNothing);
          expect(find.text('CH-2026-0001  ·  Zoel Service Hub'), findsOneWidget);
          expect(find.text('CH-2026-0002  ·  Bravo Repairs'), findsOneWidget);
        }));

    testWidgets('searching by challan number shows only that challan\'s units', (tester) => withApi(() async {
          await open(tester);
          await type(tester, 'CH-2026-0002');
          expect(find.text('SN-B1'), findsOneWidget);
          expect(find.text('SN-B2'), findsOneWidget);
          expect(find.text('SN-A1'), findsNothing);
          expect(find.text('2 matches'), findsOneWidget);
        }));

    testWidgets('searching by serial number finds the unit', (tester) => withApi(() async {
          await open(tester);
          await type(tester, 'a1');
          expect(find.text('SN-A1'), findsOneWidget);
          expect(find.text('SN-B1'), findsNothing);
          expect(find.text('1 match'), findsOneWidget);
        }));

    testWidgets('a search with no match says so', (tester) => withApi(() async {
          await open(tester);
          await type(tester, 'ZZZ');
          expect(find.text('No pending unit matches "ZZZ".'), findsOneWidget);
        }));

    testWidgets('a challan number can be the starting search', (tester) => withApi(() async {
          await open(tester, initialQuery: 'CH-2026-0001');
          expect(find.text('SN-A1'), findsOneWidget);
          expect(find.text('SN-B1'), findsNothing);
        }));

    testWidgets('nothing pending says so', (tester) => withApi(() async {
          current = [challan('c9', 'CH-9', 'sent', 'X', [item('S', received: true)])];
          await open(tester);
          expect(find.text('Nothing is waiting to be received.'), findsOneWidget);
        }));

    testWidgets('ticking a unit opens its form; replaced asks for the new serial number', (tester) => withApi(() async {
          await open(tester);
          await tester.tap(find.text('SN-A1'));
          await tester.pump();
          expect(find.text('Repair cost (₹)'), findsOneWidget);
          expect(find.text('New serial number'), findsNothing);
          await tester.tap(find.text('Replaced'));
          await tester.pump();
          expect(find.text('New serial number'), findsOneWidget);
          expect(find.text('Receive 1 unit'), findsOneWidget);
        }));

    testWidgets('what was ticked and typed survives the search changing', (tester) => withApi(() async {
          await open(tester);
          await tester.tap(find.text('SN-A1'));
          await tester.pump();
          await tester.enterText(field('Repair cost (₹)'), '250');
          await tester.enterText(field('Remarks (optional)'), 'PSU changed');
          await type(tester, 'CH-2026-0002');
          expect(find.text('SN-A1'), findsNothing);
          expect(find.text('1 ticked (1 hidden by the search)'), findsOneWidget);
          await type(tester, '');
          expect(find.text('1 ticked'), findsOneWidget);
          // The form is back, and still holds what was typed: the box shows it, not just the code behind it.
          expect(tester.widget<TextField>(field('Repair cost (₹)')).controller!.text, '250');
          expect(tester.widget<TextField>(field('Remarks (optional)')).controller!.text, 'PSU changed');
        }));

    testWidgets('Tick all shown ticks a whole challan, and Untick shown undoes it', (tester) => withApi(() async {
          await open(tester);
          await type(tester, 'CH-2026-0002');
          await tester.tap(find.text('Tick all shown'));
          await tester.pump();
          expect(find.text('2 ticked'), findsOneWidget);
          expect(find.text('Untick shown'), findsOneWidget);
          await tester.tap(find.text('Untick shown'));
          await tester.pump();
          expect(find.textContaining('ticked'), findsNothing);
        }));

    testWidgets('Clear unticks everything, hidden or not', (tester) => withApi(() async {
          await open(tester);
          await tester.tap(find.text('SN-A1'));
          await type(tester, 'CH-2026-0002');
          await tester.tap(find.text('Clear'));
          await tester.pump();
          expect(find.textContaining('ticked'), findsNothing);
          expect(find.text('Tick the units that came back'), findsOneWidget);
        }));

    testWidgets('scanning a serial that names one unit ticks it; several only searches', (tester) => withApi(() async {
          final r = await open(tester, scan: (_) async => 'SN-B2');
          await tester.tap(find.descendant(of: find.byType(ScSearchBar), matching: find.byType(ScIconButton)));
          await tester.pumpAndSettle();
          expect(find.text('1 ticked'), findsOneWidget);
          expect(r.session.toast.value?.message, 'Ticked SN-B2.');
        }));

    testWidgets('scanning a challan number lists its units without ticking any', (tester) => withApi(() async {
          await open(tester, scan: (_) async => 'CH-2026-0002');
          await tester.tap(find.descendant(of: find.byType(ScSearchBar), matching: find.byType(ScIconButton)));
          await tester.pumpAndSettle();
          expect(find.text('SN-B1'), findsOneWidget);
          expect(find.text('SN-B2'), findsOneWidget);
          expect(find.textContaining('ticked'), findsNothing);
        }));

    testWidgets('receives what was ticked, with what was entered for each', (tester) => withApi(() async {
          final r = await open(tester);
          await tester.tap(find.text('SN-A1'));
          await tester.pump();
          await tester.enterText(field('Repair cost (₹)'), '250.5');
          await tester.enterText(field('Remarks (optional)'), 'PSU changed');
          await tester.tap(find.text('SN-B1'));
          await tester.pump();
          await tester.tap(find.text('Replaced').last); // SN-B1's form is the second one
          await tester.pump();
          await tester.enterText(field('New serial number'), 'SN-B1-NEW');
          await tester.tap(find.text('Receive 2 units'));
          await tester.pumpAndSettle();

          final items = (posts.single['items'] as List).cast<Map>();
          expect(items, hasLength(2));
          expect(items[0], {'originChallanId': 'c1', 'serialNumber': 'SN-A1', 'action': 'repaired', 'repairCost': 250.5, 'newSerialNumber': '', 'remarks': 'PSU changed'});
          expect(items[1], {'originChallanId': 'c2', 'serialNumber': 'SN-B1', 'action': 'replaced', 'repairCost': 0, 'newSerialNumber': 'SN-B1-NEW', 'remarks': ''});
          expect(r.popped, [true]);
          expect(r.session.toast.value?.message, 'Items received.');
        }));

    testWidgets('a replaced unit needs its new serial number, even when the search hides it', (tester) => withApi(() async {
          final r = await open(tester);
          await tester.tap(find.text('SN-A1'));
          await tester.pump();
          await tester.tap(find.text('Replaced'));
          await tester.pump();
          await type(tester, 'CH-2026-0002');
          await tester.tap(find.text('SN-B1'));
          await tester.pump();
          await tester.tap(find.text('Receive 2 units'));
          await tester.pumpAndSettle();
          expect(posts, isEmpty);
          expect(r.session.toast.value?.message, 'Enter the new serial number for SN-A1 (replaced).');
          expect(r.session.toast.value?.error, isTrue);
          expect(find.text('SN-A1'), findsOneWidget, reason: 'the search is cleared so the unit to fix is in view');
        }));

    testWidgets('a repair cost that is not a number is refused', (tester) => withApi(() async {
          final r = await open(tester);
          await tester.tap(find.text('SN-A1'));
          await tester.pump();
          await tester.enterText(field('Repair cost (₹)'), '-5');
          await tester.tap(find.text('Receive 1 unit'));
          await tester.pumpAndSettle();
          expect(posts, isEmpty);
          expect(r.session.toast.value?.message, 'Enter a valid repair cost for SN-A1.');
        }));

    testWidgets('a server refusal keeps the screen and the choices', (tester) => withApi(() async {
          receiveStatus = 409;
          final r = await open(tester);
          await tester.tap(find.text('SN-A1'));
          await tester.pump();
          await tester.tap(find.text('Receive 1 unit'));
          await tester.pumpAndSettle();
          expect(r.session.toast.value?.message, 'Item SN-A1 was already received.');
          expect(r.session.toast.value?.error, isTrue);
          expect(find.text('Receive 1 unit'), findsOneWidget);
          expect(r.popped, isEmpty);
        }));
  });

  group('from the challans list', () {
    Future<AppSession> openTab(WidgetTester tester, List<Map<String, dynamic>> challans) async {
      SharedPreferences.setMockInitialValues({});
      tester.view.physicalSize = const Size(1000, 4000);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      final session = AppSession()
        ..api.token = 't'
        ..user = UserSession(id: 'u1', name: 'Admin', role: 'firmAdmin');
      await session.queue.load('u1');
      final d = FirmData(session, employeeMode: false)..loading = false;
      await tester.pumpWidget(
        MultiProvider(
          providers: [
            ChangeNotifierProvider<AppSession>.value(value: session),
            ChangeNotifierProvider<OfflineQueue>.value(value: session.queue),
            ChangeNotifierProvider<FirmData>.value(value: d),
          ],
          child: MaterialApp(theme: AppTheme.dark, home: const ChallansTab()),
        ),
      );
      await tester.pump();
      await tester.pump();
      return session;
    }

    Future<void> withChallans(List<Map<String, dynamic>> challans, Future<void> Function() body) => http.runWithClient(body, () => MockClient((req) async => http.Response(jsonEncode(req.url.path == '/api/firm-admin/transport-challans' ? challans : <dynamic>[]), 200, headers: {'content-type': 'application/json'})));

    testWidgets('the receive button opens the searchable screen', (tester) => withChallans(firmChallans(), () async {
          await openTab(tester, firmChallans());
          await tester.tap(find.byIcon(PhosphorIconsRegular.trayArrowDown));
          await tester.pumpAndSettle();
          expect(find.byType(ReceiveChallanScreen), findsOneWidget);
          expect(find.text('Challan no. or serial number'), findsOneWidget);
          expect(find.text('3 units awaiting return'), findsOneWidget);
        }));

    testWidgets('with nothing to receive it says so instead of opening an empty screen', (tester) => withChallans([firmChallans()[2]], () async {
          final session = await openTab(tester, [firmChallans()[2]]);
          await tester.tap(find.byIcon(PhosphorIconsRegular.trayArrowDown));
          await tester.pumpAndSettle();
          expect(find.byType(ReceiveChallanScreen), findsNothing);
          expect(session.toast.value?.message, 'No pending sent items to receive.');
        }));
  });
}
