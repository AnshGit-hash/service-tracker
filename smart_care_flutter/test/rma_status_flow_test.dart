import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/offline_queue.dart';
import 'package:smart_care_flutter/core/session.dart';
import 'package:smart_care_flutter/dashboard/firm/firm_data.dart';
import 'package:smart_care_flutter/dashboard/firm/request_detail_screen.dart';
import 'package:smart_care_flutter/dashboard/firm/request_wizard_screen.dart';
import 'package:smart_care_flutter/sheets/status_form_fields.dart';
import 'package:smart_care_flutter/theme/app_theme.dart';
import 'package:smart_care_flutter/theme/ph_icons.dart';
import 'package:smart_care_flutter/widgets/common.dart';

/// The status of a unit on the request screen: what is offered, the forms, check → OTP → save, Undo and Reopen,
/// and correcting an entry.
void main() {
  const base = '/api/employee/service-requests/r1';
  final calls = <({String method, String path, dynamic body})>[];
  var request = <String, dynamic>{};
  // A call to this path is answered only when the test completes it.
  ({String path, Completer<void> gate})? held;
  // What the mock server answers for a call; null: it says yes.
  http.Response? Function(String method, String path, dynamic body)? answer;

  http.Response json(Object? body, [int status = 200]) => http.Response(jsonEncode(body), status, headers: {'content-type': 'application/json'});

  Map<String, dynamic> unit(String serial, String status, {bool inWarranty = false, Map<String, dynamic> extra = const {}}) => {'serialNumber': serial, 'status': status, 'problemDescription': 'No cooling', 'inWarranty': inWarranty, 'serviceCharge': 0, ...extra};
  Map<String, dynamic> row(String id, String status, String serial, Map<String, dynamic> details) => {
        'id': id,
        'status': status,
        'updatedAt': '2026-12-01T10:00:00.000Z',
        'updatedBy': 'Anita Sharma',
        'details': {...details, 'item': serial},
      };
  Map<String, dynamic> rma(List<Map<String, dynamic>> units, {List<Map<String, dynamic>> updates = const [], bool oldServer = false}) => {
        'id': 'r1',
        'rmaCode': '2026-BA3256',
        'status': units.first['status'],
        'contactId': 'c1',
        'requesterInfo': {'name': 'Meera Sharma', 'phone': '9822222222', 'type': 'customer'},
        'servicedProducts': [
          {'productName': 'Split AC', 'modelNo': 'X1', 'items': units},
        ],
        'collectible': {'serviceCharge': 0, 'courierCharge': 0, 'amountDue': 0, 'amountCollected': 0, 'balanceDue': 0, if (!oldServer) 'companyBorne': 0},
        'statusUpdates': updates,
        'serviceCenterStatusUpdates': <dynamic>[],
        'payments': <dynamic>[],
        'createdAt': '2026-09-01T10:00:00',
      };

  Map<String, dynamic> billAnswer({List<Map<String, dynamic>> lines = const [], num total = 0, bool estimateOnBill = false, num leftOff = 0}) => {
        'bill': {'lines': lines, 'customerTotal': total, 'companyBorne': 0, 'overallEstimate': 0, 'rmaTotal': total, 'received': 0, 'balance': total},
        'estimateOnBill': estimateOnBill,
        'estimateLeftOff': leftOff,
      };
  var bill = <String, dynamic>{};

  Future<void> withApi(Map<String, dynamic> r, Future<void> Function() body) {
    request = r;
    calls.clear();
    answer = null;
    held = null;
    bill = billAnswer();
    return http.runWithClient(body, () => MockClient((req) async {
          final sent = req.body.isEmpty ? null : jsonDecode(req.body);
          final path = req.url.path;
          if (req.method != 'GET') calls.add((method: req.method, path: path, body: sent));
          if (held?.path == path && sent is Map && sent['checkOnly'] != true) await held!.gate.future;
          final special = answer?.call(req.method, path, sent);
          if (special != null) return special;
          if (req.method == 'GET' && path == base) return json(request);
          if (req.method == 'GET' && path == '/api/firm-admin/service-contacts') {
            return json([
              {'_id': 's1', 'name': 'Cool Care', 'phone': '9811111111', 'address': 'Karol Bagh'},
            ]);
          }
          if (req.method == 'GET' && path == '/api/firm-admin/replacement-stock') {
            return json([
              {'_id': 'st1', 'productName': 'Split AC', 'serialNumber': 'NEW-1'},
              {'_id': 'st2', 'productName': 'Split AC', 'serialNumber': 'NEW-2'},
            ]);
          }
          if (path == '$base/bill-preview') return json(bill);
          if (path == '$base/batch-status-update' && sent['checkOnly'] == true) return json({'ok': true, 'needsOtp': (sent['updates'] as List).any((u) => const {'closed', 'same_day_replacement', 'rejected_for_service'}.contains(u['newStatus']))});
          if (req.method != 'GET') return json({'message': 'ok'});
          return json({'error': 'nope'}, 404);
        }));
  }

  Future<AppSession> open(WidgetTester tester, {String role = 'firmAdmin'}) async {
    SharedPreferences.setMockInitialValues({});
    tester.view.physicalSize = const Size(1000, 6000);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final session = AppSession()
      ..api.token = 't'
      ..user = UserSession(id: 'u1', name: 'Admin', role: role);
    await session.queue.load('u1');
    final d = FirmData(session, employeeMode: false)..loading = false;
    await tester.pumpWidget(MultiProvider(
      providers: [
        ChangeNotifierProvider<AppSession>.value(value: session),
        ChangeNotifierProvider<OfflineQueue>.value(value: session.queue),
        ChangeNotifierProvider<FirmData>.value(value: d),
      ],
      child: MaterialApp(theme: AppTheme.dark, home: const RequestDetailScreen(id: 'r1')),
    ));
    await tester.pumpAndSettle();
    return session;
  }

  Future<void> tap(WidgetTester tester, String text, {bool last = false}) async {
    final target = last ? find.text(text).last : find.text(text);
    await tester.ensureVisible(target);
    await tester.pumpAndSettle();
    await tester.tap(target);
    await tester.pumpAndSettle();
  }

  Finder field(String label) => find.descendant(of: find.byWidgetPredicate((w) => w is ScField && w.label == label), matching: find.byType(TextField));
  Future<void> type(WidgetTester tester, String label, String text, {bool last = false}) async {
    final box = last ? field(label).last : field(label);
    await tester.ensureVisible(box);
    await tester.enterText(box, text);
    await tester.pumpAndSettle(const Duration(milliseconds: 500));
  }

  List<dynamic> sent(String path) => [for (final c in calls) if (c.path == '$base/$path') c.body];

  testWidgets('only the statuses a unit may get are offered', (tester) => withApi(rma([unit('SN-1', 'gone_for_service'), unit('SN-2', 'closed')]), () async {
        await open(tester);
        expect(find.text('Update status'), findsOneWidget, reason: 'the closed unit has no next status');
        await tap(tester, 'Update status');
        expect(tester.widgetList<ChoicePill>(find.byType(ChoicePill)).map((p) => p.label), ['Back from Service', 'Same Day Replacement']);
      }));

  testWidgets('a unit out on a transport challan says to receive it first', (tester) => withApi(
          rma([
            unit('SN-1', 'gone_for_service', extra: {
              'onChallan': {'challanNumber': 'TC-7', 'sent': true},
            }),
          ]), () async {
        await open(tester);
        expect(find.textContaining('Out on transport challan TC-7. Receive it on the challan first'), findsOneWidget);
        expect(find.text('Undo last status'), findsNothing);
        await tap(tester, 'Update status');
        expect(find.text('Back from Service'), findsNothing);
        expect(find.text('Replacement unit'), findsOneWidget, reason: 'a replacement is all that can be given meanwhile');
      }));

  testWidgets('gone for service: a saved center and who carries it, checked first and saved without an OTP', (tester) => withApi(rma([unit('SN-1', 'in_for_service')]), () async {
        final session = await open(tester);
        await tap(tester, 'Update status');
        await tap(tester, 'Gone for Service');
        await tap(tester, 'Cool Care (9811111111)');
        await tap(tester, 'Hand carry');
        await tap(tester, 'Save status');
        expect(find.text('Enter the name of the person carrying the unit.'), findsOneWidget, reason: 'nothing is sent while a field is missing');
        expect(calls, isEmpty);
        await type(tester, 'Person name *', 'Ravi');
        await type(tester, 'Courier / carrying charge (₹)', '150');
        await tap(tester, 'Save status');

        final saves = sent('batch-status-update');
        expect(saves, hasLength(2));
        expect(saves.first['checkOnly'], true);
        expect(saves.last.containsKey('checkOnly'), isFalse);
        final update = (saves.last['updates'] as List).single as Map;
        expect(update['serialNumber'], 'SN-1');
        expect(update['newStatus'], 'gone_for_service');
        expect(update['details'], containsPair('serviceCenterId', 's1'));
        expect(update['details'], containsPair('dispatchMode', 'hand_carry'));
        expect(update['details'], containsPair('personName', 'Ravi'));
        expect(update['details'], containsPair('outboundCourierCharge', 150));
        expect(update['details'], containsPair('chargeTo', 'customer'));
        expect(sent('send-otp'), isEmpty);
        expect(session.toast.value?.message, 'Status updated.');
      }));

  testWidgets('in-house repair in warranty: the company is suggested, and damage found turns it to the customer', (tester) => withApi(rma([unit('SN-1', 'in_for_service', inWarranty: true)]), () async {
        await open(tester);
        await tap(tester, 'Update status');
        await tap(tester, 'In House Repair');
        expect(find.textContaining('Suggested: Company bears it.'), findsOneWidget);
        await tap(tester, 'Water damage');
        expect(find.textContaining('Suggested: Customer pays.'), findsOneWidget);
        await type(tester, 'Engineer name *', 'Mohan');
        await type(tester, 'Part / service', 'Fan motor');
        await type(tester, 'Cost (₹)', '450');
        expect(find.text('Rs. 450.00'), findsOneWidget);
        await tap(tester, 'Save status');
        final details = (sent('batch-status-update').last['updates'] as List).single['details'] as Map;
        expect(details['engineerName'], 'Mohan');
        expect(details['partsAndServices'], [
          {'name': 'Fan motor', 'cost': 450},
        ]);
        expect(details['repairCharge'], 450);
        expect(details['chargeTo'], 'customer');
        expect(details['waterDamage'], true);
      }));

  testWidgets('closing: the bill is shown, the OTP is asked for after the check, and a wrong code keeps the form', (tester) => withApi(rma([unit('SN-1', 'back_from_service')]), () async {
        await open(tester);
        bill = billAnswer(total: 900, lines: [
          {'editId': 'u1', 'label': 'Service center repair', 'amountText': '₹900.00', 'pending': false, 'payer': 'customer', 'detail': 'Fan 900'},
        ]);
        await tap(tester, 'Update status');
        await tap(tester, 'Closed');
        expect(find.text('Service center repair'), findsOneWidget);
        expect(find.text('Customer total'), findsOneWidget);
        await type(tester, 'Part / service', 'Gas');
        await type(tester, 'Cost (₹)', '100');
        expect((sent('bill-preview').last['entry'] as Map)['details'], containsPair('totalAmount', 100));
        await type(tester, 'Name *', 'Meera');
        answer = (method, path, body) => path == '$base/batch-status-update' && body['otp'] == '111111' ? json({'error': 'Invalid OTP.'}, 400) : null;
        await tap(tester, 'Continue to OTP');
        expect(sent('batch-status-update').single['checkOnly'], true);
        expect(sent('send-otp').single, {
          'serialNumbers': ['SN-1'],
        });
        await type(tester, 'OTP', '111111');
        await tap(tester, 'Verify and save');
        expect(find.text('Invalid OTP.'), findsOneWidget);
        await type(tester, 'OTP', '222222');
        await tap(tester, 'Verify and save');
        final saved = sent('batch-status-update').last as Map;
        expect(saved['otp'], '222222');
        final details = (saved['updates'] as List).single['details'] as Map;
        expect(details['resolution'], 'repaired');
        expect(details['totalAmount'], 100);
        expect(details['receivedByName'], 'Meera');
        expect(find.text('Customer OTP'), findsNothing);
      }));

  testWidgets('a change the server refuses sends no OTP', (tester) => withApi(rma([unit('SN-1', 'in_for_service')]), () async {
        final session = await open(tester);
        answer = (method, path, body) => path == '$base/batch-status-update' ? json({'error': 'SN-1 was changed by someone else.'}, 409) : null;
        await tap(tester, 'Update status');
        await tap(tester, 'Rejected for Service');
        await type(tester, 'Reason for rejection *', 'Burnt');
        await tap(tester, 'Continue to OTP');
        expect(sent('send-otp'), isEmpty);
        expect(session.toast.value?.message, 'SN-1 was changed by someone else.');
        expect(find.text('1 status change is not saved yet'), findsOneWidget, reason: 'what was typed is kept');
      }));

  testWidgets('a close cannot go on without its bill, and the bill can be asked for again', (tester) => withApi(rma([unit('SN-1', 'in_house_repair')]), () async {
        await open(tester);
        var fail = true;
        answer = (method, path, body) => path == '$base/bill-preview' && fail ? json({'error': 'The bill could not be worked out.'}, 500) : null;
        await tap(tester, 'Update status');
        await tap(tester, 'Closed');
        expect(find.text('The bill could not be worked out.'), findsOneWidget);
        await type(tester, 'Name *', 'Meera');
        await tap(tester, 'Continue to OTP');
        expect(find.text('The bill of this unit is not loaded yet.'), findsOneWidget);
        fail = false;
        await tap(tester, 'Try again');
        expect(find.text('Customer total'), findsOneWidget);
        await tap(tester, 'Continue to OTP');
        expect(find.text('Customer OTP'), findsOneWidget);
      }));

  testWidgets('with an intake estimate on the bill, the payer is asked for and named', (tester) => withApi(rma([unit('SN-1', 'in_house_repair')]), () async {
        await open(tester);
        bill = billAnswer(total: 500, estimateOnBill: true);
        await tap(tester, 'Update status');
        await tap(tester, 'Closed');
        expect(find.textContaining('The customer is billed the estimate from intake.'), findsOneWidget);
        await tap(tester, 'Company bears it (no charge)');
        await type(tester, 'Reason *', 'Goodwill');
        await type(tester, 'Name *', 'Meera');
        await tap(tester, 'Continue to OTP');
        final details = (sent('batch-status-update').single['updates'] as List).single['details'] as Map;
        expect(details['chargeTo'], 'company');
        expect(details['chargeToReason'], 'Goodwill');
        expect((sent('bill-preview').last['entry'] as Map)['details'], containsPair('chargeTo', 'company'));
      }));

  testWidgets('two units: changes wait together, and a stock unit is offered once', (tester) => withApi(rma([unit('SN-1', 'in_for_service'), unit('SN-2', 'in_for_service')]), () async {
        await open(tester);
        Future<void> replace(int index, String stock) async {
          await tester.tap(find.text('Update status').at(index));
          await tester.pumpAndSettle();
          await tap(tester, 'Same Day Replacement');
          await tap(tester, stock);
          await type(tester, 'Name *', 'Meera');
          await tap(tester, 'Continue to OTP');
        }

        await replace(0, 'Split AC · NEW-1');
        expect(find.text('1 status change is not saved yet'), findsOneWidget);
        expect(calls.where((c) => c.path.endsWith('batch-status-update')), isEmpty);
        await tester.tap(find.text('Update status'));
        await tester.pumpAndSettle();
        await tap(tester, 'Same Day Replacement');
        expect(find.text('Split AC · NEW-1'), findsNothing);
        expect((sent('bill-preview').last['waiting'] as List).single['serialNumber'], 'SN-1');
        await tap(tester, 'Split AC · NEW-2');
        await type(tester, 'Name *', 'Meera');
        await tap(tester, 'Continue to OTP');
        expect(find.text('2 status changes are not saved yet'), findsOneWidget);
        await tap(tester, 'Save');
        expect(sent('send-otp').single, {
          'serialNumbers': ['SN-1', 'SN-2'],
        });
        await type(tester, 'OTP', '123456');
        await tap(tester, 'Verify and save');
        final updates = sent('batch-status-update').last['updates'] as List;
        expect(updates.map((u) => u['details']['replacementStockId']), ['st1', 'st2']);
      }));

  testWidgets('undo asks for the reason; an employee is not offered Reopen', (tester) => withApi(rma([unit('SN/1', 'in_house_repair'), unit('SN-2', 'closed')]), () async {
        await open(tester, role: 'employee');
        expect(find.text('Reopen'), findsNothing);
        await tap(tester, 'Undo last status');
        expect(find.textContaining('It is In House Repair now and goes back to the status it had before.'), findsOneWidget);
        await tap(tester, 'Undo last status', last: true);
        expect(calls, isEmpty, reason: 'no reason yet');
        await type(tester, 'Reason *', ' wrong unit ');
        await tap(tester, 'Undo last status', last: true);
        final call = calls.single;
        expect(call.path, '$base/items/SN%2F1/undo-status');
        expect(call.body, {'reason': 'wrong unit', 'expectedStatus': 'in_house_repair'});
      }));

  testWidgets('a firm admin can reopen, and a refusal is shown in the form', (tester) => withApi(rma([unit('SN-1', 'closed')]), () async {
        await open(tester);
        answer = (method, path, body) => path.endsWith('undo-status') ? json({'error': 'Undo the receive on the challan first.'}, 409) : null;
        await tap(tester, 'Reopen');
        await type(tester, 'Reason *', 'Came back');
        await tap(tester, 'Reopen', last: true);
        expect(find.text('Undo the receive on the challan first.'), findsOneWidget);
      }));

  testWidgets('"Update repair" opens the repair entry, and saving sends the whole entry', (tester) => withApi(
          rma([unit('SN-1', 'in_house_repair')], updates: [
            row('u1', 'in_house_repair', 'SN-1', {'engineerName': 'Mohan', 'partsAndServices': <dynamic>[], 'repairCharge': 0, 'chargeTo': 'customer', 'notes': ''}),
          ]), () async {
        await open(tester);
        await tap(tester, 'Update repair');
        expect(tester.widget<TextField>(field('Engineer name *')).controller!.text, 'Mohan');
        await type(tester, 'Part / service', 'Fan');
        await type(tester, 'Cost (₹)', '450');
        await tap(tester, 'Save changes');
        final put = calls.singleWhere((c) => c.method == 'PUT');
        expect(put.path, '$base/status/u1');
        expect(put.body['details']['repairCharge'], 450);
        expect(calls.where((c) => c.path.contains('common-details')), isEmpty);
      }));

  testWidgets('the history reads in plain words, and an undone row has no pencil', (tester) => withApi(
          rma([unit('SN-1', 'in_for_service')], updates: [
            row('u1', 'gone_for_service', 'SN-1', {'serviceCenterName': 'Cool Care', 'dispatchMode': 'hand_carry', 'personName': 'Ravi', 'outboundCourierCharge': 150, 'chargeTo': 'company', 'reversed': true, 'voided': true}),
          ]), () async {
        await open(tester);
        expect(find.byTooltip('Edit entry'), findsNothing);
        await tap(tester, 'Gone for Service');
        expect(find.textContaining('Service center: Cool Care', findRichText: true), findsOneWidget);
        expect(find.textContaining('Carried by: Ravi', findRichText: true), findsOneWidget);
      }));

  testWidgets('with a server from before these forms, nothing can be changed here', (tester) => withApi(
          rma([unit('SN-1', 'in_house_repair')], oldServer: true, updates: [
            row('u1', 'in_house_repair', 'SN-1', {'engineerName': 'Mohan'}),
          ]), () async {
        await open(tester);
        expect(find.textContaining('The server of this app has to be updated'), findsOneWidget);
        for (final label in ['Update status', 'Update repair', 'Undo last status']) {
          expect(find.text(label), findsNothing);
        }
        expect(find.byTooltip('Edit entry'), findsNothing);
      }));

  testWidgets('leaving with a change that is not saved asks first', (tester) => withApi(rma([unit('SN-1', 'in_for_service'), unit('SN-2', 'in_for_service')]), () async {
        await open(tester);
        await tester.tap(find.text('Update status').first);
        await tester.pumpAndSettle();
        await tap(tester, 'Rejected for Service');
        await type(tester, 'Reason for rejection *', 'Burnt');
        await tap(tester, 'Continue to OTP');
        await tester.binding.handlePopRoute();
        await tester.pumpAndSettle();
        expect(find.text('Leave without saving?'), findsOneWidget);
        await tap(tester, 'Stay');
        expect(find.text('1 status change is not saved yet'), findsOneWidget);
        await tap(tester, 'Remove');
        expect(find.textContaining('not saved yet'), findsNothing);
      }));

  testWidgets('every form fits a narrow phone', (tester) => withApi(rma([unit('SN-1', 'back_from_service')]), () async {
        await open(tester);
        tester.view.physicalSize = const Size(640, 1280); // 320 logical points wide
        await tester.pumpAndSettle();
        await tap(tester, 'Update status');
        for (final status in ['Gone for Service', 'In House Repair', 'Closed', 'Same Day Replacement', 'Rejected for Service']) {
          await tap(tester, status);
          final e = tester.takeException();
          expect(e, isNull, reason: '$status ${e is FlutterError ? e.toStringDeep() : ''}');
        }
      }));

  testWidgets('Edit RMA: damage marked before stays marked, a new tick is sent', (tester) => withApi(rma([unit('SN-1', 'in_for_service')]), () async {
        SharedPreferences.setMockInitialValues({});
        tester.view.physicalSize = const Size(1000, 6000);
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
          child: MaterialApp(
            theme: AppTheme.dark,
            home: RequestWizardScreen(initial: {
              ...rma([
                {...unit('SN-1', 'in_for_service', inWarranty: true), 'purchaseDate': '2026-03-01T00:00:00.000Z', 'waterDamage': true},
              ]),
              '_id': 'r1',
            }),
          ),
        ));
        await tester.pumpAndSettle();
        expect(find.textContaining('In warranty · Water damage'), findsOneWidget);
        await tester.tap(find.byIcon(PhosphorIconsRegular.notePencil).first);
        await tester.pumpAndSettle();
        expect(find.textContaining('The RMA slip will say that charges may apply'), findsOneWidget);
        await tap(tester, 'Physical damage');
        await tap(tester, 'Save changes');
        final item = (((calls.firstWhere((c) => c.method == 'PUT').body['servicedProducts'] as List).single as Map)['items'] as List).single as Map;
        expect(item['waterDamage'], true);
        expect(item['physicalDamage'], true);
      }));

  Future<void> reject(WidgetTester tester, {int index = 0}) async {
    await tester.tap(find.text('Update status').at(index));
    await tester.pumpAndSettle();
    await tap(tester, 'Rejected for Service');
    await type(tester, 'Reason for rejection *', 'Burnt');
    await tap(tester, 'Continue to OTP');
  }

  final repairEntry = row('u1', 'in_house_repair', 'SN-1', {'engineerName': 'Mohan', 'partsAndServices': [{'name': 'Fan', 'cost': 900}], 'repairCharge': 900, 'chargeTo': 'customer', 'notes': ''});

  testWidgets('the arrow in the header asks as well', (tester) => withApi(rma([unit('SN-1', 'in_for_service'), unit('SN-2', 'in_for_service')]), () async {
        await open(tester);
        // The page is the first one in the test; the arrow is there only when there is one to go back to.
        final nav = tester.state<NavigatorState>(find.byType(Navigator));
        final page = MultiProvider(
          providers: [ChangeNotifierProvider<FirmData>.value(value: tester.element(find.byType(RequestDetailScreen)).read<FirmData>())],
          child: const RequestDetailScreen(id: 'r1'),
        );
        unawaited(nav.push(MaterialPageRoute<void>(builder: (_) => page)));
        await tester.pumpAndSettle();
        await reject(tester);
        await tester.tap(find.byIcon(PhosphorIconsRegular.arrowLeft));
        await tester.pumpAndSettle();
        expect(find.text('Leave without saving?'), findsOneWidget);
        await tap(tester, 'Leave');
        expect(find.byIcon(PhosphorIconsRegular.arrowLeft), findsNothing, reason: 'the page was left');
      }));

  testWidgets('the OTP sheet stays open while the code is checked, and the pencil is held', (tester) => withApi(rma([unit('SN-1', 'in_house_repair')], updates: [repairEntry]), () async {
        final session = await open(tester);
        expect(find.byTooltip('Edit entry'), findsOneWidget);
        await tap(tester, 'Update status');
        await tap(tester, 'Rejected for Service');
        await type(tester, 'Reason for rejection *', 'Burnt');
        await tap(tester, 'Continue to OTP');
        expect(find.byTooltip('Edit entry'), findsNothing);
        await type(tester, 'OTP', '123456');
        held = (path: '$base/batch-status-update', gate: Completer<void>());
        await tester.tap(find.text('Verify and save'));
        await tester.pump();
        await tester.tapAt(const Offset(200, 20)); // outside the sheet
        await tester.drag(find.text('Customer OTP'), const Offset(0, 900), warnIfMissed: false);
        await tester.binding.handlePopRoute();
        await tester.pump(const Duration(seconds: 1));
        expect(find.text('Customer OTP'), findsOneWidget);
        held!.gate.complete();
        await tester.pumpAndSettle();
        expect(find.text('Customer OTP'), findsNothing);
        expect(session.toast.value?.message, 'Status updated.');
        expect(find.textContaining('not saved yet'), findsNothing);
      }));

  testWidgets('an undo with no clear answer closes the form and reads the page again, so it is not done twice', (tester) => withApi(rma([unit('SN-1', 'closed')]), () async {
        final session = await open(tester);
        answer = (method, path, body) {
          if (!path.endsWith('undo-status')) return null;
          request = rma([unit('SN-1', 'back_from_service')]); // it was done after all
          throw TimeoutException('slow');
        };
        await tap(tester, 'Reopen');
        await type(tester, 'Reason *', 'Came back');
        await tap(tester, 'Reopen', last: true);
        expect(calls.where((c) => c.path.endsWith('undo-status')), hasLength(1));
        expect(find.text('Reason *'), findsNothing);
        expect(find.text('Back from Service'), findsOneWidget, reason: 'the page shows where the unit is now');
        expect(session.toast.value?.error, isTrue);
      }));

  testWidgets('a correction made from the bill refreshes it, and warns about the change that still waits', (tester) => withApi(rma([unit('SN-1', 'in_house_repair'), unit('SN-2', 'in_for_service')], updates: [repairEntry]), () async {
        final session = await open(tester);
        Map<String, dynamic> billOf(num amount) => billAnswer(total: amount, lines: [
              {'editId': 'u1', 'label': 'In-house repair', 'amountText': 'Rs. $amount', 'pending': false, 'payer': 'customer', 'detail': ''},
            ]);
        bill = billOf(900);
        await tester.tap(find.text('Update status').first);
        await tester.pumpAndSettle();
        await tap(tester, 'Closed');
        await type(tester, 'Name *', 'Meera');
        await tap(tester, 'Continue to OTP');
        expect(find.text('New status: Closed, not saved yet'), findsOneWidget);
        await tap(tester, 'Change');
        await tap(tester, 'Continue');
        await tap(tester, 'Closed');
        await tap(tester, 'Edit', last: true);
        await type(tester, 'Cost (₹)', '600', last: true);
        // Refused first: nothing may say that it was saved.
        answer = (method, path, body) => path == '$base/status/u1' ? json({'error': 'Changed by someone else.'}, 409) : null;
        await tap(tester, 'Save changes');
        expect(find.text('Changed by someone else.'), findsOneWidget);
        await tester.tap(find.byIcon(PhosphorIconsRegular.x).last);
        await tester.pumpAndSettle();
        expect(session.toast.value?.message ?? '', isNot(contains('The entry is saved')));
        answer = null;
        await tap(tester, 'Edit', last: true);
        await type(tester, 'Cost (₹)', '600', last: true);
        bill = billOf(600);
        await tap(tester, 'Save changes');
        expect(find.text('Rs. 600'), findsOneWidget);
        expect(session.toast.value?.message, contains('SN-1 is still waiting to be saved as Closed'));
      }));

  testWidgets('a correction that is refused is shown, also when somebody tries to close the form', (tester) => withApi(rma([unit('SN-1', 'in_house_repair')], updates: [repairEntry]), () async {
        await open(tester);
        await tap(tester, 'Update repair');
        held = (path: '$base/status/u1', gate: Completer<void>());
        answer = (method, path, body) => method == 'PUT' ? json({'error': 'Changed by someone else.'}, 409) : null;
        await tester.ensureVisible(find.text('Save changes'));
        await tester.tap(find.text('Save changes'));
        await tester.pump();
        await tester.tapAt(const Offset(200, 20));
        await tester.pump(const Duration(seconds: 1));
        held!.gate.complete();
        await tester.pumpAndSettle();
        expect(find.text('Changed by someone else.'), findsOneWidget);
      }));

  testWidgets('stock is offered first on both closing forms, and can be loaded again after a failure', (tester) => withApi(rma([unit('SN-1', 'in_house_repair')]), () async {
        await open(tester);
        var fail = true;
        answer = (method, path, body) => path == '/api/firm-admin/replacement-stock' && fail ? json({'error': 'x'}, 500) : null;
        await tap(tester, 'Update status');
        await tap(tester, 'Same Day Replacement');
        expect(find.text('The replacement stock could not be loaded.'), findsOneWidget);
        expect(find.textContaining('No replacement unit is available'), findsNothing);
        fail = false;
        await tap(tester, 'Load the stock again');
        expect(find.text('Split AC · NEW-1'), findsOneWidget);
        await tap(tester, 'Closed');
        await tap(tester, 'Replaced');
        expect(find.text('Split AC · NEW-1'), findsOneWidget);
      }));

  testWidgets('the keyboard stays open when the first bill arrives', (tester) => withApi(rma([unit('SN-1', 'in_house_repair')]), () async {
        await open(tester);
        bill = billAnswer(total: 500, estimateOnBill: true);
        held = (path: '$base/bill-preview', gate: Completer<void>());
        await tap(tester, 'Update status');
        await tester.tap(find.text('Closed'));
        await tester.pump(const Duration(milliseconds: 100));
        await tester.enterText(field('Part / service'), 'Fan');
        await tester.pump();
        expect(tester.testTextInput.hasAnyClients, isTrue);
        final box = tester.state(field('Part / service'));
        held!.gate.complete();
        await tester.pumpAndSettle();
        expect(find.text('Customer total'), findsOneWidget);
        expect(tester.state(field('Part / service')), same(box));
        expect(tester.testTextInput.hasAnyClients, isTrue);
      }));

  testWidgets('history: what was changed is said, a service center status has a plain name', (tester) => withApi({
        ...rma([unit('SN-2', 'in_for_service')], updates: [
          row('u1', 'informationUpdated', 'SN-2', {'changes': 'Serial corrected from SN-1 to SN-2 by Anita', 'serialCorrection': {'from': 'SN-1', 'to': 'SN-2'}}),
        ]),
        'serviceCenterStatusUpdates': [row('s1', 'under_repair', 'SN-2', {})],
      }, () async {
        await open(tester);
        expect(find.text('Under Repair'), findsOneWidget);
        await tap(tester, 'Information Updated');
        expect(find.textContaining('Serial corrected from SN-1 to SN-2 by Anita', findRichText: true), findsOneWidget);
      }));
}
