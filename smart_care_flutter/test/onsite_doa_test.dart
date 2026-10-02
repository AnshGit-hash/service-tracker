import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/offline_queue.dart';
import 'package:smart_care_flutter/core/onsite_doa.dart';
import 'package:smart_care_flutter/core/serial_history.dart';
import 'package:smart_care_flutter/core/session.dart';
import 'package:smart_care_flutter/dashboard/shared/onsite_close_screen.dart';
import 'package:smart_care_flutter/dashboard/shared/onsite_detail_screen.dart';
import 'package:smart_care_flutter/dashboard/shared/onsite_doa_card.dart';
import 'package:smart_care_flutter/dashboard/shared/onsite_doa_request_screen.dart';
import 'package:smart_care_flutter/dashboard/shared/serial_history_panel.dart';
import 'package:smart_care_flutter/theme/app_theme.dart';
import 'package:smart_care_flutter/widgets/common.dart';

Map<String, dynamic> replacement() => {'serialNumber': 'NEW-001', 'productName': 'Split AC', 'modelNo': 'X1'};

Map<String, dynamic> doa(String status, {Map<String, dynamic>? replacement, String id = 'doa1'}) => {
  '_id': id,
  'status': status,
  'faultySerialNumber': 'OLD-999',
  'productName': 'Split AC',
  'reason': 'Compressor seized',
  'photos': <String>[],
  'requestedAt': '2026-09-20T05:00:00.000Z',
  'replacement': ?replacement,
};

Map<String, dynamic> job({String status = 'work_in_progress', List<Map<String, dynamic>> doas = const [], String? warranty = 'in_warranty', Map<String, dynamic>? carryOver}) => <String, dynamic>{
  '_id': 'job1',
  'ticketId': 'OS-2026-0011',
  'status': status,
  'customerDetails': <String, dynamic>{'name': 'Rahul', 'phone': '9876543210', 'address': '12 Main St'},
  'productDetails': <String, dynamic>{'name': 'Split AC', 'serialNumber': 'OLD-999', 'problemDescription': 'Not cooling'},
  'warranty': warranty == null ? null : <String, dynamic>{'decision': warranty, 'override': null},
  'doaRequests': doas,
  'warrantyCarryOver': ?carryOver,
};

void main() {
  final received = <({String method, String path, Map<String, dynamic> body})>[];
  var stockOptions = <Map<String, dynamic>>[];

  setUp(() {
    received.clear();
    stockOptions = [];
  });

  Future<void> withApi(Future<void> Function() body) => http.runWithClient(body, () => MockClient((req) async {
        received.add((method: req.method, path: req.url.path, body: req.body.isEmpty ? <String, dynamic>{} : Map<String, dynamic>.from(jsonDecode(req.body) as Map)));
        final payload = req.url.path.endsWith('/doa/stock-options') ? {'success': true, 'options': stockOptions} : {'success': true};
        return http.Response(jsonEncode(payload), 200, headers: {'content-type': 'application/json'});
      }));

  Future<AppSession> pumpScreen(WidgetTester tester, Widget screen, {String role = 'engineer', Size size = const Size(1000, 4000)}) async {
    SharedPreferences.setMockInitialValues({});
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final session = AppSession()
      ..api.token = 't'
      ..user = UserSession(id: 'u1', name: 'User', role: role);
    await session.queue.load('u1');
    await tester.pumpWidget(
      MultiProvider(
        providers: [ChangeNotifierProvider<AppSession>.value(value: session), ChangeNotifierProvider<OfflineQueue>.value(value: session.queue)],
        child: MaterialApp(theme: AppTheme.dark, home: screen),
      ),
    );
    await tester.pump();
    return session;
  }

  Future<void> settleIo(WidgetTester tester) async {
    await tester.pump(const Duration(milliseconds: 50));
    await tester.pump();
  }

  Future<void> pumpCard(WidgetTester tester, Map<String, dynamic> j, {required bool engineer}) =>
      pumpScreen(tester, Scaffold(body: SingleChildScrollView(child: Padding(padding: const EdgeInsets.all(16), child: OnsiteDoaCard(job: j, isEngineer: engineer, onChanged: () {})))), role: engineer ? 'engineer' : 'firmAdmin');

  group('reading the DOA requests', () {
    test('only requested and approved ones are active', () {
      final j = job(doas: [doa('rejected', id: 'a'), doa('requested', id: 'b'), doa('cancelled', id: 'c')]);
      expect(recordIdOf(activeDoaOf(j)), 'b');
      expect(needsDoaDecision(j), isTrue);
      expect(approvedDoaOf(j), isNull);
    });

    test('an approved one is no longer waiting for a decision', () {
      final j = job(doas: [doa('approved', replacement: replacement())]);
      expect(needsDoaDecision(j), isFalse);
      expect(approvedDoaOf(j), isNotNull);
      expect(activeDoaOf(j), isNotNull);
    });

    test('a delivered one is history, not active', () {
      final j = job(status: 'closed', doas: [doa('delivered', replacement: replacement())]);
      expect(activeDoaOf(j), isNull);
      expect(deliveredDoaOf(j), isNotNull);
    });

    test('no requests, or garbage, reads as none', () {
      expect(doaRequestsOf({}), isEmpty);
      expect(doaRequestsOf({'doaRequests': 'x'}), isEmpty);
      expect(activeDoaOf({'doaRequests': [1, null]}), isNull);
    });

    test('the replacement line reads serial, product and model', () {
      expect(doaReplacementLine(replacement()), 'NEW-001 · Split AC (X1)');
      expect(doaReplacementLine({'serialNumber': 'S1', 'productName': 'Fan'}), 'S1 · Fan');
      expect(doaReplacementLine(null), '');
    });
  });

  group('serial history', () {
    test('reads records, the replacement and the carry-over', () {
      final h = SerialHistory.fromJson({
        'records': [
          {'reference': 'OS-1', 'kind': 'on_site', 'status': 'closed'},
        ],
        'replacement': {'reference': 'OS-1', 'replacedSerial': 'OLD-1'},
        'carryOver': {'originalPurchaseDate': '2026-03-01T00:00:00.000Z', 'replacedSerialNumber': 'OLD-1'},
      });
      expect(h.isEmpty, isFalse);
      expect(h.records, hasLength(1));
      expect(h.replacedSerial, 'OLD-1');
      expect(h.carryOverDate, DateTime.utc(2026, 3, 1));
    });

    test('nothing known is empty', () {
      expect(SerialHistory.fromJson(null).isEmpty, isTrue);
      expect(SerialHistory.fromJson({'records': []}).isEmpty, isTrue);
      expect(SerialHistory.fromJson({'records': []}).carryOverDate, isNull);
    });

    test('a purchase date stays on its calendar day', () {
      expect(dayOf('2026-03-01T00:00:00.000Z'), DateTime.utc(2026, 3, 1));
      expect(dayOf('nonsense'), isNull);
      expect(dayOf(null), isNull);
    });

    Future<void> pumpPanel(WidgetTester tester, {SerialHistory? history, bool loading = false, bool phoneGiven = true}) =>
        pumpScreen(tester, Scaffold(body: SingleChildScrollView(child: SerialHistoryPanel(history: history, loading: loading, phoneGiven: phoneGiven))));

    testWidgets('nothing before the first lookup, a spinner while looking', (tester) async {
      await pumpPanel(tester);
      expect(find.byType(Text), findsNothing);
      await pumpPanel(tester, loading: true);
      expect(find.text('Checking this serial number…'), findsOneWidget);
    });

    testWidgets('a serial never seen says so', (tester) async {
      await pumpPanel(tester, history: const SerialHistory());
      expect(find.text('No earlier service record for this serial number.'), findsOneWidget);
    });

    testWidgets('a replacement unit for the same customer counts the warranty from the original purchase', (tester) async {
      await pumpPanel(
        tester,
        history: SerialHistory.fromJson({
          'records': [
            {'reference': 'OS-2026-0003', 'kind': 'on_site', 'status': 'closed', 'date': '2026-08-01T00:00:00.000Z', 'customerName': 'Rahul'},
          ],
          'replacement': {'reference': 'OS-2026-0003', 'issuedAt': '2026-08-01T00:00:00.000Z', 'replacedSerial': 'OLD-1'},
          'carryOver': {'originalPurchaseDate': '2026-03-01T00:00:00.000Z', 'replacedSerialNumber': 'OLD-1'},
        }),
      );
      expect(find.text('Seen before: 1 earlier record'), findsOneWidget);
      expect(find.textContaining('replacement unit issued under OS-2026-0003'), findsOneWidget);
      expect(find.textContaining('warranty counts from the original purchase on 1 Mar 2026'), findsOneWidget);
    });

    testWidgets('a replacement unit for another customer starts a new warranty; with no phone yet it asks for one', (tester) async {
      final history = SerialHistory.fromJson({
        'records': [
          {'reference': 'OS-2026-0003', 'kind': 'on_site', 'status': 'closed', 'date': '2026-08-01T00:00:00.000Z', 'customerName': 'Someone'},
        ],
        'replacement': {'reference': 'OS-2026-0003', 'issuedAt': '2026-08-01T00:00:00.000Z', 'replacedSerial': 'OLD-1'},
      });
      await pumpPanel(tester, history: history);
      expect(find.textContaining('issued to a different customer, so it starts a new warranty here'), findsOneWidget);
      await pumpPanel(tester, history: history, phoneGiven: false);
      expect(find.textContaining("Enter the customer's phone number"), findsOneWidget);
      expect(find.textContaining('different customer'), findsNothing);
    });
  });

  group('DOA card', () {
    testWidgets('nothing without a DOA request', (tester) async {
      await pumpCard(tester, job(), engineer: true);
      expect(find.text('DOA REQUESTS'), findsNothing);
    });

    testWidgets('engineer: can withdraw a request that is waiting, and it goes to the cancel route', (tester) => withApi(() async {
      await pumpCard(tester, job(status: 'doa', doas: [doa('requested')]), engineer: true);
      expect(find.text('Waiting for approval'), findsOneWidget);
      expect(find.text('OLD-999 · Split AC'), findsOneWidget);
      expect(find.text('Approve and choose the new unit'), findsNothing);
      await tester.tap(find.text('Withdraw request'));
      await tester.pump();
      await settleIo(tester);
      expect(received.single.path, '/api/on-site/requests/job1/doa/doa1/cancel');
      expect(received.single.body['reason'], isNotEmpty);
    }));

    testWidgets('engineer: an approved request shows the new unit and has no buttons', (tester) async {
      await pumpCard(tester, job(status: 'doa', doas: [doa('approved', replacement: replacement())]), engineer: true);
      expect(find.text('NEW-001 · Split AC (X1)'), findsOneWidget);
      expect(find.byType(ScButton), findsNothing);
    });

    testWidgets('office: a waiting request can be approved or rejected, using its own wording', (tester) async {
      await pumpCard(tester, job(status: 'doa', doas: [doa('requested')]), engineer: false);
      expect(find.text('Needs a decision'), findsOneWidget);
      expect(find.text('Approve and choose the new unit'), findsOneWidget);
      expect(find.text('Reject'), findsOneWidget);
      expect(find.text('Withdraw request'), findsNothing);
    });

    testWidgets('office: approving picks a unit from stock and sends its id', (tester) => withApi(() async {
      stockOptions = [
        {'id': 'stock1', 'serialNumber': 'NEW-001', 'productName': 'Split AC', 'modelNo': 'X1', 'suggested': true},
        {'id': 'stock2', 'serialNumber': 'NEW-002', 'productName': 'Fan', 'modelNo': ''},
      ];
      await pumpCard(tester, job(status: 'doa', doas: [doa('requested')]), engineer: false);
      await tester.tap(find.text('Approve and choose the new unit'));
      await tester.pump();
      await settleIo(tester);
      await tester.pumpAndSettle();
      expect(received.single.path, '/api/on-site/requests/job1/doa/stock-options');
      expect(find.text('NEW-001'), findsOneWidget);
      expect(find.text('Split AC · X1 · matches this job'), findsOneWidget);
      expect(tester.widget<ScButton>(find.widgetWithText(ScButton, 'Approve and tell the engineer')).onTap, isNull, reason: 'nothing chosen yet');
      await tester.tap(find.text('NEW-001'));
      await tester.pump();
      await tester.tap(find.widgetWithText(ScButton, 'Approve and tell the engineer'));
      await tester.pump();
      await settleIo(tester);
      expect(received.last.path, '/api/on-site/requests/job1/doa/doa1/approve');
      expect(received.last.body, {'stockItemId': 'stock1', 'notes': ''});
    }));

    testWidgets('office: with nothing in stock the unit is typed in by hand', (tester) => withApi(() async {
      await pumpCard(tester, job(status: 'doa', doas: [doa('requested')]), engineer: false);
      await tester.tap(find.text('Approve and choose the new unit'));
      await tester.pump();
      await settleIo(tester);
      await tester.pumpAndSettle();
      expect(find.text('Serial number of the new unit *'), findsOneWidget);
      await tester.enterText(find.descendant(of: find.ancestor(of: find.text('Serial number of the new unit *'), matching: find.byType(ScField)), matching: find.byType(TextField)), 'MAN-7');
      await tester.pump();
      await tester.tap(find.widgetWithText(ScButton, 'Approve and tell the engineer'));
      await tester.pump();
      await settleIo(tester);
      expect(received.last.path, '/api/on-site/requests/job1/doa/doa1/approve');
      expect(received.last.body['serialNumber'], 'MAN-7');
      expect(received.last.body['productName'], 'Split AC', reason: 'starts from the job\'s product');
      expect(received.last.body.containsKey('stockItemId'), isFalse);
    }));

    testWidgets('office: an approved request can be called off, a delivered one cannot', (tester) async {
      await pumpCard(tester, job(status: 'doa', doas: [doa('approved', replacement: replacement())]), engineer: false);
      expect(find.text('Call off this DOA'), findsOneWidget);
      expect(find.text('Approve and choose the new unit'), findsNothing);
      await pumpCard(tester, job(status: 'closed', doas: [doa('delivered', replacement: replacement())]), engineer: false);
      expect(find.text('Replacement handed over'), findsWidgets);
      expect(find.byType(ScButton), findsNothing);
    });

    testWidgets('newest first, and a rejected one shows why', (tester) async {
      final rejected = {...doa('rejected', id: 'old'), 'rejectReason': 'Try the capacitor first'};
      await pumpCard(tester, job(status: 'work_in_progress', doas: [rejected, doa('requested', id: 'new')]), engineer: false);
      expect(find.text('Try the capacitor first'), findsOneWidget);
      final waiting = tester.getTopLeft(find.text('Needs a decision')).dy;
      final rejectedTag = tester.getTopLeft(find.text('Rejected').first).dy;
      expect(waiting, lessThan(rejectedTag));
    });
  });

  group('request screen', () {
    testWidgets('starts from the job\'s serial, and cannot be sent without a reason and a photo', (tester) async {
      await pumpScreen(tester, OnsiteDoaRequestScreen(job: job()));
      expect(find.text('OLD-999'), findsOneWidget);
      expect(tester.widget<ScButton>(find.widgetWithText(ScButton, 'Send DOA request')).onTap, isNull);
      await tester.enterText(find.byType(TextField).at(1), 'Compressor seized');
      await tester.pump();
      expect(tester.widget<ScButton>(find.widgetWithText(ScButton, 'Send DOA request')).onTap, isNull, reason: 'a photo of the fault is required');
    });
  });

  group('job screen', () {
    testWidgets('engineer: Request DOA is offered while working, on hold, or in progress', (tester) async {
      await pumpScreen(tester, OnsiteDetailScreen(job: job()));
      expect(find.text('Request DOA (beyond repair)'), findsOneWidget);
      expect(find.textContaining('Escalate'), findsNothing);
    });

    testWidgets('engineer: Request DOA opens the form when the product is in warranty', (tester) async {
      await pumpScreen(tester, OnsiteDetailScreen(job: job()));
      await tester.tap(find.text('Request DOA (beyond repair)'));
      await tester.pumpAndSettle();
      expect(find.text('Request a DOA'), findsOneWidget);
    });

    testWidgets('engineer: an out-of-warranty product cannot be replaced as a DOA', (tester) async {
      await pumpScreen(tester, OnsiteDetailScreen(job: job(warranty: 'out_of_warranty')));
      await tester.tap(find.text('Request DOA (beyond repair)'));
      await tester.pumpAndSettle();
      expect(find.text('Request a DOA'), findsNothing);
    });

    testWidgets('engineer: a waiting DOA shows a banner and the withdraw button, no close button', (tester) async {
      await pumpScreen(tester, OnsiteDetailScreen(job: job(status: 'doa', doas: [doa('requested')])));
      expect(find.textContaining('Waiting for the office to approve the DOA'), findsOneWidget);
      expect(find.text('Withdraw request'), findsOneWidget);
      expect(find.text('Close job'), findsNothing);
      expect(find.text('Hand over & close'), findsNothing);
      expect(find.text('Request DOA (beyond repair)'), findsNothing);
    });

    testWidgets('engineer: an approved DOA names the unit to hand over and closes by handover', (tester) async {
      await pumpScreen(tester, OnsiteDetailScreen(job: job(status: 'doa', doas: [doa('approved', replacement: replacement())])));
      expect(find.textContaining('Hand over NEW-001 · Split AC (X1)'), findsOneWidget);
      expect(find.text('Hand over & close'), findsOneWidget);
      expect(find.text('Close job'), findsNothing);
    });

    testWidgets('office: a waiting DOA has the decision buttons and no close button', (tester) async {
      await pumpScreen(tester, OnsiteDetailScreen(job: job(status: 'doa', doas: [doa('requested')])), role: 'firmAdmin');
      expect(find.textContaining('asked for a DOA'), findsOneWidget);
      expect(find.text('Approve and choose the new unit'), findsOneWidget);
      expect(find.text('Close job'), findsNothing);
      expect(find.text('Hand over & close'), findsNothing);
    });

    testWidgets('office: once approved the job can be closed by the handover', (tester) async {
      await pumpScreen(tester, OnsiteDetailScreen(job: job(status: 'doa', doas: [doa('approved', replacement: replacement())])), role: 'firmAdmin');
      expect(find.text('Hand over & close'), findsOneWidget);
      expect(find.text('Call off this DOA'), findsOneWidget);
      expect(find.text('Close job'), findsNothing);
    });

    testWidgets('a replacement unit says where its warranty comes from', (tester) async {
      await pumpScreen(
        tester,
        OnsiteDetailScreen(
          job: job(carryOver: {'originalPurchaseDate': '2026-03-01T00:00:00.000Z', 'originalSerialNumber': 'ORIG-1', 'replacedSerialNumber': 'OLD-1', 'reference': 'OS-2026-0003'}),
        ),
      );
      expect(find.textContaining('1 Mar 2026'), findsWidgets);
    });
  });

  group('close screen for a DOA', () {
    final approvedJob = job(status: 'doa', doas: [doa('approved', replacement: replacement())]);

    testWidgets('hands over the new unit, charges nothing, and skips the repair questions', (tester) async {
      await pumpScreen(tester, OnsiteCloseScreen(job: approvedJob));
      expect(find.text('Hand over & close'), findsWidgets);
      expect(find.text('NEW-001 · Split AC (X1)'), findsOneWidget);
      expect(find.text('OLD-999 · Split AC'), findsOneWidget);
      expect(find.text('WHAT WAS DAMAGED'), findsNothing);
      expect(find.text('CHARGES'), findsNothing);
      expect(find.text('PAYMENT'), findsNothing);
      expect(find.text('Service charge (₹)'), findsNothing);
    });

    testWidgets('a plain job still asks what was damaged', (tester) async {
      await pumpScreen(tester, OnsiteCloseScreen(job: job()));
      expect(find.text('WHAT WAS DAMAGED'), findsOneWidget);
      expect(find.text('Hand over & close'), findsNothing);
    });

    testWidgets('sends only the summary, follow-up and OTP', (tester) => withApi(() async {
      await pumpScreen(tester, OnsiteCloseScreen(job: approvedJob));
      await tester.enterText(find.descendant(of: find.ancestor(of: find.text('Summary'), matching: find.byType(ScField)), matching: find.byType(TextField)), 'Unit beyond repair; new unit handed over');
      await tester.pump();
      await tester.tap(find.text('Send OTP to customer'));
      await tester.pump();
      await settleIo(tester);
      await tester.enterText(find.descendant(of: find.ancestor(of: find.text('Customer OTP').last, matching: find.byType(ScField)), matching: find.byType(TextField)), '4321');
      await tester.pump();
      await tester.tap(find.widgetWithText(ScButton, 'Hand over & close').last);
      await tester.pump();
      await settleIo(tester);
      final close = received.lastWhere((r) => r.path.endsWith('/close'));
      expect(close.path, '/api/on-site/requests/job1/close');
      expect(close.body, {'otp': '4321', 'resolutionSummary': 'Unit beyond repair; new unit handed over', 'followUpRequired': false, 'followUpNotes': ''});
    }));
  });
}

String? recordIdOf(Map<String, dynamic>? m) => m == null ? null : '${m['_id']}';
