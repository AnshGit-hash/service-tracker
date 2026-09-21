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
import 'package:smart_care_flutter/dashboard/firm/challan_details.dart';
import 'package:smart_care_flutter/dashboard/firm/firm_data.dart';
import 'package:smart_care_flutter/dashboard/firm/tabs/challans_tab.dart';
import 'package:smart_care_flutter/theme/app_theme.dart';
import 'package:smart_care_flutter/widgets/pdf_viewer_screen.dart';

/// A challan the way the server sends it: two units, one already back from the service centre.
Map<String, dynamic> sampleChallan({String status = 'partially_received', bool withPdf = true}) => {
      '_id': 'ch1',
      'challanNumber': 'CH-2026-0007',
      'serviceCenterName': 'Zoel Service Hub',
      'status': status,
      'createdAt': '2026-09-10T15:05:00',
      'updatedAt': '2026-09-15T10:00:00',
      'createdByName': 'Asha',
      'weight': '4 kg',
      'notes': 'Handle with care',
      if (withPdf) 'pdfUrl': 'https://storage.smarttcare.com/smart-care/transport-challans/CH-2026-0007.pdf',
      if (status != 'open')
        'dispatchDetails': {'mode': 'courier', 'courierName': 'BlueDart', 'docketNumber': 'D123', 'totalCourierCharge': 150, 'sentAt': '2026-09-11T09:00:00'},
      'items': [
        {
          'serialNumber': 'SN-AWAITING',
          'productName': '4MP Bullet Camera',
          'modelNo': 'ZL-4MP',
          'customerName': 'Ramesh',
          'rmaCode': '2026-BA3256',
          'problemDescription': 'No video output',
          'startingStatus': 'in_for_service',
          'received': false,
        },
        {
          'serialNumber': 'SN-BACK',
          'productName': 'NVR 8 Channel',
          'modelNo': 'ZL-NVR8',
          'customerName': 'Meera',
          'rmaCode': '2026-ZZ0002',
          'problemDescription': 'Does not boot',
          'startingStatus': 'gone_for_service',
          'received': true,
          'receiveDetails': {
            'action': 'repaired',
            'repairCost': 250,
            'newSerialNumber': '',
            'remarks': 'Power board replaced',
            'receivedAt': '2026-09-14T10:30:00',
            'receiveMode': 'courier',
            'courierName': 'DTDC',
            'docketNumber': 'X9',
            'inboundCourierCharge': 75.5,
          },
          'receiveReversalHistory': [
            {'reversedAt': '2026-09-13T09:00:00'}
          ],
        },
      ],
    };

void main() {
  group('reading a challan', () {
    test('a unit is not sent, awaiting return or received back', () {
      expect(challanItemPhase('open', {}), ChallanItemPhase.notSent);
      expect(challanItemPhase('sent', {}), ChallanItemPhase.awaiting);
      expect(challanItemPhase('partially_received', {'received': false}), ChallanItemPhase.awaiting);
      expect(challanItemPhase('fully_received', {'received': true}), ChallanItemPhase.received);
      expect(challanItemPhase('open', {'received': true}), ChallanItemPhase.received, reason: 'a receive always wins');
    });

    test('what the service centre did', () {
      expect(receiveActionLabel('repaired'), 'Repaired');
      expect(receiveActionLabel('replaced'), 'Replaced');
      expect(receiveActionLabel('returned_unrepaired'), 'Returned unrepaired');
      expect(receiveActionLabel(null), 'Received');
      expect(receiveActionLabel('scrapped'), 'Scrapped');
    });

    test('received units come first, the rest keep their order', () {
      final items = [
        {'serialNumber': 'a'},
        {'serialNumber': 'b', 'received': true},
        {'serialNumber': 'c'},
        {'serialNumber': 'd', 'received': true},
      ];
      expect(itemsReceivedFirst(items).map((i) => i['serialNumber']), ['b', 'd', 'a', 'c']);
      expect(receivedCount(items), 2);
    });

    test('dates and money', () {
      expect(formatDateTime('2026-09-21T15:05:00'), '21/09/2026, 3:05 pm');
      expect(formatDateTime('2026-09-21T09:00:00'), '21/09/2026, 9:00 am');
      expect(formatDateTime(null), '—');
      expect(formatDateTime('garbled'), 'garbled');
      expect(rupees(250), 'Rs. 250');
      expect(rupees(75.5), 'Rs. 75.50');
      expect(rupees(null), 'Rs. 0');
      expect(rupees('120'), 'Rs. 120');
    });

    test('how it was dispatched', () {
      expect(dispatchSummary({}), isNull, reason: 'nothing until it is sent');
      expect(dispatchExtraRows({}), isEmpty);
      final courier = {
        'dispatchDetails': {'mode': 'courier', 'courierName': 'BlueDart', 'docketNumber': 'D123', 'totalCourierCharge': 150, 'sentAt': '2026-09-11T09:00:00'}
      };
      expect(dispatchSummary(courier), 'Courier · BlueDart · D123');
      expect(dispatchExtraRows(courier).map((r) => '${r.k}: ${r.v}'), ['Courier charge: Rs. 150', 'Sent on: 11/09/2026, 9:00 am']);
      final hand = {
        'dispatchDetails': {'mode': 'hand_carry', 'personName': 'Ravi', 'totalCourierCharge': 0}
      };
      expect(dispatchSummary(hand), 'Hand carry · Ravi');
      expect(dispatchExtraRows(hand).map((r) => '${r.k}: ${r.v}'), ['Courier charge: Rs. 0']);
      expect(dispatchSummary({'dispatchDetails': {'mode': 'courier'}}), 'Courier', reason: 'no dangling separators when nothing else was recorded');
    });

    test('how a unit came back', () {
      expect(returnLogistics({}), isNull);
      expect(returnLogistics({'receiveMode': 'hand_carry', 'personName': 'Ravi'}), 'Hand carry by Ravi');
      expect(returnLogistics({'courierName': 'DTDC', 'docketNumber': 'X9'}), 'DTDC / X9');
      expect(returnLogistics({'inboundCourierCharge': 40}), 'Courier / No docket');
    });
  });

  group('the details of a challan', () {
    Future<void> show(WidgetTester tester, Map<String, dynamic> challan) async {
      tester.view.physicalSize = const Size(1000, 6000);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(MaterialApp(theme: AppTheme.dark, home: Scaffold(body: SingleChildScrollView(child: ChallanDetails(challan: challan)))));
    }

    testWidgets('the summary carries what the web shows', (tester) async {
      await show(tester, sampleChallan());
      for (final text in ['Zoel Service Hub', '10/09/2026, 3:05 pm · Asha', '15/09/2026, 10:00 am', '2 total · 1 received back', '4 kg', 'Courier · BlueDart · D123', 'Rs. 150', '11/09/2026, 9:00 am', 'Handle with care', 'Ready', 'Partially Received']) {
        expect(find.text(text), findsOneWidget, reason: text);
      }
    });

    testWidgets('a unit still out says it is awaiting return, with its problem and starting status', (tester) async {
      await show(tester, sampleChallan());
      expect(find.text('4MP Bullet Camera'), findsOneWidget);
      expect(find.text('ZL-4MP'), findsOneWidget);
      expect(find.text('SN-AWAITING'), findsOneWidget);
      expect(find.text('Ramesh'), findsOneWidget);
      expect(find.text('2026-BA3256'), findsOneWidget);
      expect(find.text('No video output'), findsOneWidget);
      expect(find.text('In For Service'), findsOneWidget);
      expect(find.text('Awaiting return'), findsOneWidget);
      expect(find.text('This unit has not been received back from the service centre yet.'), findsOneWidget);
    });

    testWidgets('a unit that is back shows what was done, what it cost and how it returned', (tester) async {
      await show(tester, sampleChallan());
      expect(find.text('Received back'), findsOneWidget);
      expect(find.text('Repaired'), findsOneWidget);
      expect(find.text('14/09/2026, 10:30 am'), findsOneWidget);
      expect(find.text('Rs. 250'), findsOneWidget);
      expect(find.text('DTDC / X9'), findsOneWidget);
      expect(find.text('Rs. 75.50'), findsOneWidget);
      expect(find.text('Power board replaced'), findsOneWidget);
      expect(find.text('1 reversal recorded.'), findsOneWidget);
      // Nobody typed a new serial number: the unit came back under the one it left with.
      expect(find.text('SN-BACK'), findsNWidgets(2));
    });

    testWidgets('the units come before the secondary details', (tester) async {
      await show(tester, sampleChallan());
      expect(tester.getTopLeft(find.text('NVR 8 Channel')).dy, lessThan(tester.getTopLeft(find.text('CHALLAN DETAILS')).dy));
      expect(tester.getTopLeft(find.text('Status')).dy, lessThan(tester.getTopLeft(find.text('NVR 8 Channel')).dy));
    });

    testWidgets('received units are listed first', (tester) async {
      await show(tester, sampleChallan());
      final back = tester.getTopLeft(find.text('NVR 8 Channel')).dy;
      final awaiting = tester.getTopLeft(find.text('4MP Bullet Camera')).dy;
      expect(back, lessThan(awaiting));
    });

    testWidgets('an open challan says its units have not left yet', (tester) async {
      await show(tester, sampleChallan(status: 'open', withPdf: false)..['items'] = [(sampleChallan()['items'] as List).first]);
      expect(find.text('Not sent yet'), findsOneWidget);
      expect(find.text('This unit has not left yet: the challan is still open.'), findsOneWidget);
      expect(find.text('Not generated yet'), findsOneWidget);
      expect(find.text('Sent'), findsNothing);
      expect(find.text('Courier charge'), findsNothing);
    });

    testWidgets('a challan with no units says so', (tester) async {
      await show(tester, sampleChallan()..['items'] = []);
      expect(find.text('No units were added to this challan.'), findsOneWidget);
    });
  });

  group('the challans list', () {
    Future<void> withApi(Future<void> Function() body, List<Map<String, dynamic>> challans) => http.runWithClient(body, () => MockClient((req) async {
          return http.Response(jsonEncode(req.url.path == '/api/firm-admin/transport-challans' ? challans : <dynamic>[]), 200, headers: {'content-type': 'application/json'});
        }));

    Future<void> open(WidgetTester tester) async {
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
    }

    testWidgets('opening a challan shows every unit and where it stands', (tester) => withApi(() async {
          await open(tester);
          await tester.tap(find.text('CH-2026-0007'));
          await tester.pumpAndSettle();
          expect(find.text('Awaiting return'), findsOneWidget);
          expect(find.text('Received back'), findsOneWidget);
          expect(find.text('Power board replaced'), findsOneWidget);
          expect(find.text('View challan PDF'), findsOneWidget);
        }, [sampleChallan()]));

    testWidgets('the PDF button opens the PDF inside the app', (tester) => withApi(() async {
          await open(tester);
          await tester.tap(find.text('CH-2026-0007'));
          await tester.pumpAndSettle();
          await tester.ensureVisible(find.text('View challan PDF'));
          await tester.tap(find.text('View challan PDF'));
          await tester.pump();
          await tester.pump(const Duration(milliseconds: 400));
          expect(find.byType(PdfViewerScreen), findsOneWidget);
          expect(tester.widget<PdfViewerScreen>(find.byType(PdfViewerScreen)).url, endsWith('/transport-challans/CH-2026-0007.pdf'));
          expect(find.text('CH-2026-0007'), findsWidgets, reason: 'the viewer is headed by the challan number');
        }, [sampleChallan()]));
  });
}
