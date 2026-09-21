import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/challan_logistics.dart';
import 'package:smart_care_flutter/core/offline_queue.dart';
import 'package:smart_care_flutter/core/session.dart';
import 'package:smart_care_flutter/dashboard/firm/firm_data.dart';
import 'package:smart_care_flutter/dashboard/firm/logistics_panel.dart';
import 'package:smart_care_flutter/dashboard/firm/mark_sent_sheet.dart';
import 'package:smart_care_flutter/dashboard/firm/receive_challan_screen.dart';
import 'package:smart_care_flutter/dashboard/firm/tabs/challans_tab.dart';
import 'package:smart_care_flutter/theme/app_theme.dart';

void main() {
  group('what is sent', () {
    test('nothing when the section was left closed', () {
      expect(logisticsBody(const LogisticsInput(courierName: 'DTDC', charge: '100')), isNull, reason: 'typed but the section was never opened');
      expect(logisticsError(const LogisticsInput(mode: TravelMode.handCarry), hand: 'x'), isNull);
    });

    test('a courier: its name, docket and charge, and no person', () {
      final body = logisticsBody(const LogisticsInput(enabled: true, courierName: ' DTDC ', docketNumber: ' D123 ', personName: 'Ravi', charge: '150'));
      expect(body, {'mode': 'courier', 'courierName': 'DTDC', 'docketNumber': 'D123', 'personName': '', 'totalCourierCharge': 150.0});
    });

    test('a person carrying it: their name and any charge, and no courier details typed earlier', () {
      final body = logisticsBody(const LogisticsInput(enabled: true, mode: TravelMode.handCarry, courierName: 'DTDC', docketNumber: 'D123', personName: ' Ravi ', charge: '20.5'));
      expect(body, {'mode': 'hand_carry', 'courierName': '', 'docketNumber': '', 'personName': 'Ravi', 'totalCourierCharge': 20.5});
    });

    test('opened but nothing entered is a courier with no details and no charge', () {
      expect(logisticsBody(const LogisticsInput(enabled: true)), {'mode': 'courier', 'courierName': '', 'docketNumber': '', 'personName': '', 'totalCourierCharge': 0.0});
    });

    test('a hand carry needs the person\'s name; a courier does not need anything', () {
      expect(logisticsError(const LogisticsInput(enabled: true, mode: TravelMode.handCarry, personName: '  '), hand: 'who?'), 'who?');
      expect(logisticsError(const LogisticsInput(enabled: true, mode: TravelMode.handCarry, personName: 'Ravi'), hand: 'who?'), isNull);
      expect(logisticsError(const LogisticsInput(enabled: true), hand: 'who?'), isNull);
    });

    test('a charge must be a number, not below zero', () {
      expect(logisticsError(const LogisticsInput(enabled: true, charge: '-5'), hand: 'x'), isNotNull);
      expect(logisticsError(const LogisticsInput(enabled: true, charge: 'abc'), hand: 'x'), isNotNull);
      expect(logisticsError(const LogisticsInput(enabled: true, charge: '149.50'), hand: 'x'), isNull);
      expect(logisticsError(const LogisticsInput(enabled: true, charge: ''), hand: 'x'), isNull);
      expect(chargeOf('abc'), 0);
      expect(chargeOf('-3'), 0);
      expect(chargeOf(' 12.5 '), 12.5);
    });

    test('the split across units', () {
      expect(shareLine(150, 3), '₹150.00 ÷ 3 units ≈ ₹50.00 each');
      expect(shareLine(100, 3), '₹100.00 ÷ 3 units ≈ ₹33.33 each');
      expect(shareLine(50, 1), '₹50.00 ÷ 1 unit ≈ ₹50.00 each');
      expect(shareLine(0, 3), isNull);
      expect(shareLine(150, 0), isNull);
    });
  });

  group('the panel', () {
    late LogisticsController controller;
    Future<void> show(WidgetTester tester, {int units = 3, bool forReturn = false}) async {
      tester.view.physicalSize = const Size(1000, 3000);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      controller = LogisticsController();
      addTearDown(controller.dispose);
      await tester.pumpWidget(MaterialApp(theme: ThemeData.dark(), home: Scaffold(body: SingleChildScrollView(child: LogisticsPanel(controller: controller, units: units, forReturn: forReturn)))));
    }

    testWidgets('closed until asked for', (tester) async {
      await show(tester);
      expect(find.text('Add courier / hand-carry details'), findsOneWidget);
      expect(find.text('Courier name'), findsNothing);
      expect(find.text('Person name *'), findsNothing);
    });

    testWidgets('opening it shows the courier boxes; switching to hand carry swaps them for the person', (tester) async {
      await show(tester);
      await tester.tap(find.text('Add courier / hand-carry details'));
      await tester.pump();
      expect(find.text('Courier name'), findsOneWidget);
      expect(find.text('Docket / tracking no.'), findsOneWidget);
      expect(find.text('Total courier charge (₹)'), findsOneWidget);
      expect(find.text('Person name *'), findsNothing);

      await tester.tap(find.textContaining('Hand carry'));
      await tester.pump();
      expect(find.text('Person name *'), findsOneWidget);
      expect(find.text('Any related charge (₹)'), findsOneWidget);
      expect(find.text('Courier name'), findsNothing, reason: 'a courier\'s boxes have no place on a hand carry');
      expect(find.text('Docket / tracking no.'), findsNothing);
      expect(find.text('Total courier charge (₹)'), findsNothing);

      await tester.tap(find.text('Via courier'));
      await tester.pump();
      expect(find.text('Courier name'), findsOneWidget);
      expect(find.text('Person name *'), findsNothing, reason: 'and back: the form follows the mode both ways');
    });

    testWidgets('what was typed is still there after switching modes and back', (tester) async {
      await show(tester);
      await tester.tap(find.text('Add courier / hand-carry details'));
      await tester.pump();
      await tester.enterText(find.widgetWithText(TextField, '').first, 'DTDC');
      await tester.enterText(find.byType(TextField).last, '150');
      await tester.tap(find.textContaining('Hand carry'));
      await tester.pump();
      await tester.tap(find.text('Via courier'));
      await tester.pump();
      expect(controller.courier.text, 'DTDC');
      expect(controller.charge.text, '150');
      expect(tester.widget<TextField>(find.byType(TextField).first).controller!.text, 'DTDC', reason: 'the box shows it, not just the controller');
    });

    testWidgets('a charge shows what each unit will carry, as it is typed', (tester) async {
      await show(tester, units: 3);
      await tester.tap(find.text('Add courier / hand-carry details'));
      await tester.pump();
      expect(find.textContaining('÷'), findsNothing);
      await tester.enterText(find.byType(TextField).last, '150');
      await tester.pump();
      expect(find.textContaining('₹150.00 ÷ 3 units ≈ ₹50.00 each'), findsOneWidget);
      expect(find.text('Hide courier / hand-carry details · ₹150.00'), findsOneWidget);
    });

    testWidgets('the return wording is used when units are coming back', (tester) async {
      await show(tester, forReturn: true);
      expect(find.text('Add return courier / hand-carry details'), findsOneWidget);
      await tester.tap(find.text('Add return courier / hand-carry details'));
      await tester.pump();
      expect(find.text('Return docket / tracking no.'), findsOneWidget);
      await tester.tap(find.textContaining('Hand carry'));
      await tester.pump();
      expect(find.text('Who brought these back?'), findsOneWidget);
    });

    testWidgets('closing it again hides the boxes but keeps the values', (tester) async {
      await show(tester);
      await tester.tap(find.text('Add courier / hand-carry details'));
      await tester.pump();
      await tester.enterText(find.byType(TextField).first, 'DTDC');
      await tester.tap(find.textContaining('Hide courier'));
      await tester.pump();
      expect(find.text('Courier name'), findsNothing);
      expect(controller.enabled, isFalse);
      expect(controller.courier.text, 'DTDC');
    });
  });

  group('Mark sent', () {
    Future<List<String>> open(WidgetTester tester, {Map<String, dynamic>? challan, required void Function(Map<String, dynamic>?) onResult}) async {
      tester.view.physicalSize = const Size(1000, 3600);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      final errors = <String>[];
      await tester.pumpWidget(MaterialApp(
        theme: ThemeData.dark(),
        home: Builder(builder: (context) => Scaffold(body: TextButton(onPressed: () async => onResult(await showMarkSentSheet(context, challan: challan ?? {'challanNumber': 'CH-1', 'serviceCenterName': 'Zoel Service Hub', 'items': [{}, {}, {}]}, onError: errors.add)), child: const Text('go')))),
      ));
      await tester.tap(find.text('go'));
      await tester.pumpAndSettle();
      return errors;
    }

    testWidgets('says what will happen', (tester) async {
      await open(tester, onResult: (_) {});
      expect(find.textContaining('sent to Zoel Service Hub (3 items)'), findsOneWidget);
    });

    testWidgets('confirming with no details sends none', (tester) async {
      Map<String, dynamic>? result;
      await open(tester, onResult: (r) => result = r);
      await tester.tap(find.text('Confirm mark sent'));
      await tester.pumpAndSettle();
      expect(result, {'logistics': null});
    });

    testWidgets('a courier: name, docket and charge go along', (tester) async {
      Map<String, dynamic>? result;
      await open(tester, onResult: (r) => result = r);
      await tester.tap(find.text('Add courier / hand-carry details'));
      await tester.pump();
      await tester.enterText(find.byType(TextField).at(0), 'DTDC');
      await tester.enterText(find.byType(TextField).at(1), 'D123');
      await tester.enterText(find.byType(TextField).at(2), '150');
      await tester.tap(find.text('Confirm mark sent'));
      await tester.pumpAndSettle();
      expect(result, {'logistics': {'mode': 'courier', 'courierName': 'DTDC', 'docketNumber': 'D123', 'personName': '', 'totalCourierCharge': 150.0}});
    });

    testWidgets('switching from hand carry to courier changes the form, and only the courier\'s details go', (tester) async {
      Map<String, dynamic>? result;
      await open(tester, onResult: (r) => result = r);
      await tester.tap(find.text('Add courier / hand-carry details'));
      await tester.pump();
      await tester.tap(find.textContaining('Hand carry'));
      await tester.pump();
      await tester.enterText(find.byType(TextField).first, 'Ravi');
      await tester.tap(find.text('Via courier'));
      await tester.pump();
      expect(find.text('Person name *'), findsNothing);
      expect(find.text('Courier name'), findsOneWidget);
      await tester.enterText(find.byType(TextField).at(0), 'BlueDart');
      await tester.tap(find.text('Confirm mark sent'));
      await tester.pumpAndSettle();
      expect(result, {'logistics': {'mode': 'courier', 'courierName': 'BlueDart', 'docketNumber': '', 'personName': '', 'totalCourierCharge': 0.0}});
    });

    testWidgets('a hand carry needs the person\'s name: nothing is confirmed without it', (tester) async {
      Map<String, dynamic>? result = {'untouched': null};
      final errors = await open(tester, onResult: (r) => result = r);
      await tester.tap(find.text('Add courier / hand-carry details'));
      await tester.pump();
      await tester.tap(find.textContaining('Hand carry'));
      await tester.pump();
      await tester.tap(find.text('Confirm mark sent'));
      await tester.pump();
      expect(errors, ['Enter who is carrying these items to the service centre.']);
      expect(find.text('Confirm mark sent'), findsOneWidget, reason: 'the sheet stays open');
      await tester.enterText(find.byType(TextField).first, 'Ravi');
      await tester.tap(find.text('Confirm mark sent'));
      await tester.pumpAndSettle();
      expect((result!['logistics'] as Map)['personName'], 'Ravi');
      expect((result!['logistics'] as Map)['mode'], 'hand_carry');
    });
  });

  group('through the challans list', () {
    final calls = <({String method, String path, Map<String, dynamic> body})>[];

    Future<void> withApi(Future<void> Function() body) {
      calls.clear();
      final challan = {
        '_id': 'c1',
        'challanNumber': 'CH-2026-0001',
        'status': 'open',
        'serviceCenterName': 'Zoel Service Hub',
        'createdAt': '2026-09-10T10:00:00',
        'items': [
          {'serialNumber': 'SN-1', 'productName': 'Camera', 'received': false},
        ],
      };
      return http.runWithClient(body, () => MockClient((req) async {
            final json = {'content-type': 'application/json'};
            calls.add((method: req.method, path: req.url.path, body: req.body.isEmpty ? {} : Map<String, dynamic>.from(jsonDecode(req.body) as Map)));
            if (req.url.path == '/api/firm-admin/transport-challans' && req.method == 'GET') return http.Response(jsonEncode([challan]), 200, headers: json);
            return http.Response(jsonEncode({'message': 'ok'}), 200, headers: json);
          }));
    }

    testWidgets('Mark sent sends the status with the trip\'s details', (tester) => withApi(() async {
          SharedPreferences.setMockInitialValues({});
          tester.view.physicalSize = const Size(1000, 4000);
          tester.view.devicePixelRatio = 2;
          addTearDown(tester.view.reset);
          final session = AppSession()
            ..api.token = 't'
            ..user = UserSession(id: 'u1', name: 'Admin', role: 'firmAdmin');
          await session.queue.load('u1');
          final d = FirmData(session, employeeMode: false)..loading = false;
          await tester.pumpWidget(MultiProvider(
            providers: [
              ChangeNotifierProvider<AppSession>.value(value: session),
              ChangeNotifierProvider<OfflineQueue>.value(value: session.queue),
              ChangeNotifierProvider<FirmData>.value(value: d),
            ],
            child: MaterialApp(theme: AppTheme.dark, home: const ChallansTab()),
          ));
          await tester.pump();
          await tester.pump();
          await tester.tap(find.text('CH-2026-0001'));
          await tester.pumpAndSettle();
          await tester.ensureVisible(find.text('Mark sent'));
          await tester.tap(find.text('Mark sent'));
          await tester.pumpAndSettle();
          await tester.tap(find.text('Add courier / hand-carry details'));
          await tester.pump();
          await tester.tap(find.textContaining('Hand carry'));
          await tester.pump();
          final boxes = find.descendant(of: find.byType(MarkSentForm), matching: find.byType(TextField));
          await tester.enterText(boxes.at(0), 'Ravi');
          await tester.enterText(boxes.at(1), '80');
          await tester.tap(find.text('Confirm mark sent'));
          await tester.pumpAndSettle();
          final put = calls.singleWhere((c) => c.method == 'PUT');
          expect(put.path, '/api/firm-admin/transport-challans/c1/status');
          expect(put.body, {
            'status': 'sent',
            'logistics': {'mode': 'hand_carry', 'courierName': '', 'docketNumber': '', 'personName': 'Ravi', 'totalCourierCharge': 80.0},
          });
        }));
  });

  group('receiving with return details', () {
    final posts = <Map<String, dynamic>>[];
    Future<AppSession> open(WidgetTester tester) async {
      SharedPreferences.setMockInitialValues({});
      tester.view.physicalSize = const Size(1000, 6000);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      final session = AppSession()
        ..api.token = 't'
        ..user = UserSession(id: 'u1', name: 'Admin', role: 'firmAdmin');
      await session.queue.load('u1');
      final d = FirmData(session, employeeMode: false)..loading = false;
      final challans = [
        {
          '_id': 'c1',
          'challanNumber': 'CH-1',
          'status': 'sent',
          'serviceCenterName': 'Zoel',
          'items': [
            {'serialNumber': 'SN-1', 'productName': 'Camera', 'received': false},
            {'serialNumber': 'SN-2', 'productName': 'Camera', 'received': false},
          ],
        },
      ];
      await tester.pumpWidget(MultiProvider(
        providers: [
          ChangeNotifierProvider<AppSession>.value(value: session),
          ChangeNotifierProvider<OfflineQueue>.value(value: session.queue),
          ChangeNotifierProvider<FirmData>.value(value: d),
        ],
        child: MaterialApp(theme: AppTheme.dark, home: Builder(builder: (context) => Scaffold(body: TextButton(onPressed: () => Navigator.of(context).push(MaterialPageRoute<bool>(builder: (_) => ChangeNotifierProvider.value(value: d, child: ReceiveChallanScreen(challans: challans)))), child: const Text('open'))))),
      ));
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      return session;
    }

    Future<void> withApi(Future<void> Function() body) {
      posts.clear();
      return http.runWithClient(body, () => MockClient((req) async {
            if (req.method == 'POST') posts.add(Map<String, dynamic>.from(jsonDecode(req.body) as Map));
            return http.Response(jsonEncode({'message': 'ok'}), 200, headers: {'content-type': 'application/json'});
          }));
    }

    testWidgets('closed by default: nothing about the trip is sent', (tester) => withApi(() async {
          await open(tester);
          await tester.tap(find.text('SN-1'));
          await tester.pump();
          await tester.tap(find.text('Receive 1 unit'));
          await tester.pumpAndSettle();
          expect(posts.single.containsKey('logistics'), isFalse);
        }));

    testWidgets('a courier back: name, docket, and the charge split across the ticked units', (tester) => withApi(() async {
          await open(tester);
          await tester.tap(find.text('Tick all shown'));
          await tester.pump();
          await tester.tap(find.text('Add return courier / hand-carry details'));
          await tester.pumpAndSettle();
          final boxes = find.descendant(of: find.byType(LogisticsPanel), matching: find.byType(TextField));
          await tester.enterText(boxes.at(0), 'DTDC');
          await tester.enterText(boxes.at(1), 'R99');
          await tester.enterText(boxes.at(2), '150');
          await tester.pump();
          expect(find.textContaining('₹150.00 ÷ 2 units ≈ ₹75.00 each'), findsOneWidget);
          await tester.ensureVisible(find.text('Receive 2 units'));
          await tester.tap(find.text('Receive 2 units'));
          await tester.pumpAndSettle();
          expect(posts.single['logistics'], {'mode': 'courier', 'courierName': 'DTDC', 'docketNumber': 'R99', 'personName': '', 'totalCourierCharge': 150.0});
          expect((posts.single['items'] as List), hasLength(2));
        }));

    testWidgets('a hand carry back needs a name, and nothing is received without it', (tester) => withApi(() async {
          final session = await open(tester);
          await tester.tap(find.text('SN-1'));
          await tester.pump();
          await tester.tap(find.text('Add return courier / hand-carry details'));
          await tester.pumpAndSettle();
          await tester.tap(find.textContaining('Hand carry'));
          await tester.pump();
          await tester.ensureVisible(find.text('Receive 1 unit'));
          await tester.tap(find.text('Receive 1 unit'));
          await tester.pumpAndSettle();
          expect(posts, isEmpty);
          expect(session.toast.value?.message, 'Enter who brought these items back.');
          expect(session.toast.value?.error, isTrue);
          await tester.enterText(find.descendant(of: find.byType(LogisticsPanel), matching: find.byType(TextField)).first, 'Ravi');
          await tester.tap(find.text('Receive 1 unit'));
          await tester.pumpAndSettle();
          expect(posts.single['logistics'], {'mode': 'hand_carry', 'courierName': '', 'docketNumber': '', 'personName': 'Ravi', 'totalCourierCharge': 0.0});
        }));
  });
}
