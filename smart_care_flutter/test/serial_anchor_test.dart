import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:provider/single_child_widget.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/helpers.dart';
import 'package:smart_care_flutter/core/offline_queue.dart';
import 'package:smart_care_flutter/core/onsite_ticket.dart';
import 'package:smart_care_flutter/core/serial_anchor.dart';
import 'package:smart_care_flutter/core/serial_history.dart';
import 'package:smart_care_flutter/core/session.dart';
import 'package:smart_care_flutter/dashboard/firm/firm_data.dart';
import 'package:smart_care_flutter/dashboard/firm/request_wizard_screen.dart';
import 'package:smart_care_flutter/dashboard/shared/onsite_ticket_form_screen.dart';
import 'package:smart_care_flutter/dashboard/shared/onsite_warranty_screen.dart';
import 'package:smart_care_flutter/dashboard/shared/serial_anchor_note.dart';
import 'package:smart_care_flutter/theme/app_theme.dart';
import 'package:smart_care_flutter/theme/ph_icons.dart';
import 'package:smart_care_flutter/widgets/common.dart';

/// The serial purchase-date anchor (milestone WS): the model, the error codes and the screens that use it.

Map<String, dynamic> anchorJson({
  String mode = 'on',
  String state = 'anchored',
  String? date = '2026-02-05',
  bool locked = true,
  String? reason = 'anchored',
  String label = 'First registered on 5 Feb 2026 (RMA 2026-3F9A1C)',
  bool canEdit = false,
  bool canCorrect = false,
  List<String> chain = const ['C3003'],
  String kind = 'root',
}) =>
    {
      'serial': 'C3003',
      'mode': mode,
      'state': state,
      'kind': kind,
      'purchaseDate': date,
      'locked': locked,
      'lockedReason': reason,
      'label': label,
      'origin': 'first_registration',
      'root': {'serial': chain.first, 'firstRegisteredOn': '2026-04-20', 'firstJob': {'kind': 'rma', 'code': '2026-3F9A1C'}, 'source': 'first_registration'},
      'chain': chain,
      'canEditOnThisJob': canEdit,
      'canCorrect': canCorrect,
      'correctOn': chain.first,
      'version': 4,
    };

void main() {
  group('the anchor model', () {
    test('a locked, anchored serial is read-only and keeps its origin label', () {
      final a = SerialAnchor.fromJson(anchorJson());
      expect(a.enforced, isTrue);
      expect(a.readOnly, isTrue);
      expect(a.requiresDate, isFalse);
      expect(a.purchaseDate, DateTime.utc(2026, 2, 5));
      expect(a.originCaption, 'First registered on 5 Feb 2026 (RMA 2026-3F9A1C)');
      expect(a.version, 4);
    });

    test('an inherited date carries the chain and the label', () {
      final a = SerialAnchor.fromJson(anchorJson(reason: 'inherited', kind: 'replacement', label: 'Inherited from serial A1001 via B2002', chain: ['A1001', 'B2002', 'C3003']));
      expect(a.readOnly, isTrue);
      expect(a.chainText, 'A1001 → B2002 → C3003');
      expect(a.originCaption, 'Inherited from serial A1001 via B2002');
      expect(a.rootSerial, 'A1001');
      expect(a.rootFirstJobCode, '2026-3F9A1C');
    });

    test('none and undated serials need a date (no unknown option)', () {
      for (final state in ['none', 'undated']) {
        final a = SerialAnchor.fromJson(anchorJson(state: state, date: null, locked: false, reason: null, label: ''));
        expect(a.requiresDate, isTrue, reason: state);
        expect(a.readOnly, isFalse);
        expect(a.dateMandatory, isTrue);
      }
    });

    test('the serial\'s only open job may still fix its date', () {
      final a = SerialAnchor.fromJson(anchorJson(canEdit: true));
      expect(a.readOnly, isFalse, reason: 'canEditOnThisJob keeps the field editable');
      expect(a.editableAnchored, isTrue);
      expect(a.dateMandatory, isTrue);
    });

    test('off and shadow never lock or require anything, even if the body says locked', () {
      for (final mode in ['off', 'shadow']) {
        final a = SerialAnchor.fromJson(anchorJson(mode: mode));
        expect(a.enforced, isFalse, reason: mode);
        expect(a.readOnly, isFalse);
        expect(a.requiresDate, isFalse);
        expect(a.dateMandatory, isFalse);
      }
    });

    test('placeholder and collision serials are not forced', () {
      expect(SerialAnchor.fromJson(anchorJson(state: 'placeholder', date: null, locked: false)).readOnly, isFalse);
      expect(SerialAnchor.fromJson(anchorJson(state: 'collision', date: null, locked: false)).requiresDate, isFalse);
    });

    test('missing, null or odd fields parse without throwing', () {
      expect(SerialAnchor.fromJson(null).enforced, isFalse);
      expect(SerialAnchor.fromJson({'mode': 'on'}).requiresDate, isTrue, reason: 'no state means none');
      final odd = SerialAnchor.fromJson({'mode': 'weird', 'chain': 'x', 'root': 5, 'version': 'v', 'purchaseDate': 'garbage'});
      expect(odd.mode, 'off');
      expect(odd.chain, isEmpty);
      expect(odd.version, isNull);
      expect(odd.purchaseDate, isNull);
    });

    test('a locked anchor with no date is not shown read-only', () {
      expect(SerialAnchor.fromJson(anchorJson(date: null)).readOnly, isFalse);
    });

    test('serial history parses history.anchor when present and ignores it when absent', () {
      expect(SerialHistory.fromJson({'records': [], 'anchor': anchorJson()}).anchor?.readOnly, isTrue);
      expect(SerialHistory.fromJson({'records': []}).anchor, isNull);
    });
  });

  group('IST day and grandfathered anchors', () {
    test('istToday uses the Asia/Kolkata day, not UTC', () {
      // 20:00 UTC on 10 Oct is already 11 Oct 01:30 in India.
      expect(istToday(now: DateTime.utc(2026, 10, 10, 20)), DateTime.utc(2026, 10, 11));
      expect(istToday(now: DateTime.utc(2026, 10, 10, 18, 29)), DateTime.utc(2026, 10, 10));
      expect(istToday(now: DateTime.utc(2026, 10, 10, 18, 30)), DateTime.utc(2026, 10, 11));
    });

    Map<String, dynamic> gf({bool? reviewed = false, bool canCorrect = true}) => {
          ...anchorJson(reason: 'grandfathered', label: 'Cover kept from before the switch (job X)', canCorrect: canCorrect),
          'grandfathered': {
            'firstRegistrationDate': '2024-03-02',
            'keptDate': '2024-11-20',
            'keptCoveredThrough': '2025-11-20',
            'monthsLost': 8,
            'firstJobCode': 'RMA-1',
            'keptJobCode': 'RMA-2',
            'reviewed': ?reviewed,
          },
        };

    test('the grandfathered block and lockedReason are parsed and labelled', () {
      final a = SerialAnchor.fromJson(gf());
      expect(a.isGrandfathered, isTrue);
      expect(a.grandfathered!.monthsLost, 8);
      expect(a.grandfathered!.keptCoveredThrough, DateTime.utc(2025, 11, 20));
      expect(a.originCaption, 'Longer cover kept: first registered on 2 Mar 2024, cover kept from 20 Nov 2024');
      expect(a.canReviewGrandfathered, isTrue);
    });

    test('review is offered only when the server says unreviewed and the caller may correct', () {
      expect(SerialAnchor.fromJson(gf(reviewed: true)).canReviewGrandfathered, isFalse);
      expect(SerialAnchor.fromJson(gf(reviewed: null)).canReviewGrandfathered, isFalse, reason: 'ambiguous: skip');
      expect(SerialAnchor.fromJson(gf(canCorrect: false)).canReviewGrandfathered, isFalse);
    });

    test('an older server without the block or the reason keeps working', () {
      final a = SerialAnchor.fromJson(anchorJson());
      expect(a.isGrandfathered, isFalse);
      expect(a.grandfathered, isNull);
      expect(a.canReviewGrandfathered, isFalse);
      expect(a.originCaption, 'First registered on 5 Feb 2026 (RMA 2026-3F9A1C)');
      // A reason alone, with no block, still labels sensibly.
      expect(SerialAnchor.fromJson(anchorJson(reason: 'grandfathered', label: '')).originCaption, contains('Longer cover kept'));
      expect(SerialAnchor.fromJson({'grandfathered': 'junk'}).grandfathered, isNull);
    });
  });

  group('error codes', () {
    test('each new code has a clear message', () {
      for (final code in kAnchorErrorMessages.keys) {
        final m = anchorErrorMessage(code);
        expect(m, isNotNull, reason: code);
        expect(m, isNot(contains(code)), reason: 'plain words, not the code');
      }
      expect(anchorErrorMessage('PURCHASE_DATE_REQUIRED', serial: 'SN9'), contains('serial SN9'));
      expect(anchorErrorMessage('CORRECT_ROOT_SERIAL', rootSerial: 'A1001'), contains('A1001'));
      expect(anchorErrorMessage('SOMETHING_ELSE'), isNull);
      expect(anchorErrorMessage(null), isNull);
    });

    test('friendlyError turns a coded API error into the clear message and leaves other errors alone', () {
      final api = ApiClient();
      Object? thrown;
      try {
        api.handleResponse(http.Response(jsonEncode({'error': 'Purchase date is required.', 'code': 'PURCHASE_DATE_REQUIRED', 'serial': 'SN9'}), 400, headers: {'content-type': 'application/json'}), '/api/employee/service-requests');
      } catch (e) {
        thrown = e;
      }
      expect(thrown, isA<ApiException>());
      expect((thrown as ApiException).code, 'PURCHASE_DATE_REQUIRED');
      expect(friendlyError(thrown), contains('Enter the purchase date for serial SN9'));
      expect(friendlyError(ApiException('Server said no.', 400)), 'Server said no.');
      expect(friendlyError(ApiException('x', 400, code: 'PURCHASE_DATE_INVALID')), contains('between 1 Jan 2000 and today'));
      expect(friendlyError(ApiException('x', 409, code: 'VERSION_CONFLICT')), contains('changed this purchase date'));
    });

    test('the correction form checks the date and the 10 to 300 character reason', () {
      final now = DateTime(2026, 10, 10);
      const ok = 'Invoice shows the earlier date';
      expect(correctionProblem('2026-02-05', ok, now: now), isNull);
      expect(correctionProblem('05/02/2026', ok, now: now), contains('YYYY-MM-DD'));
      expect(correctionProblem('2026-02-30', ok, now: now), contains('YYYY-MM-DD'));
      expect(correctionProblem('1999-12-31', ok, now: now), contains('2000'));
      expect(correctionProblem('2026-10-11', ok, now: now), contains('future'));
      expect(correctionProblem('2026-02-05', 'too short', now: now), contains('10 to 300'));
      expect(correctionProblem('2026-02-05', 'x' * 301, now: now), contains('10 to 300'));
    });

    test('the draft needs a date when the serial has none on record, but only for a real serial', () {
      final d = TicketDraft()
        ..customerName = 'R'
        ..customerPhone = '9876543210'
        ..address = 'a'
        ..productName = 'AC'
        ..problem = 'x'
        ..serial = 'SN1'
        ..purchaseDateRequired = true;
      expect(d.problemWith(), contains('purchase date'));
      d.purchaseDate = DateTime.utc(2026, 1, 1);
      expect(d.problemWith(), isNull);
      d
        ..purchaseDate = null
        ..serial = '';
      expect(d.problemWith(), isNull);
    });
  });

  group('screens', () {
    final calls = <({String method, String path, String query, Map<String, dynamic> body})>[];
    Map<String, dynamic>? anchorReply;
    ({int status, Map<String, dynamic> body})? createFails;

    setUp(() {
      calls.clear();
      anchorReply = null;
      createFails = null;
    });

    Future<void> withApi(Future<void> Function() body) => http.runWithClient(body, () => MockClient((req) async {
          final json = req.body.isEmpty ? <String, dynamic>{} : Map<String, dynamic>.from(jsonDecode(req.body) as Map);
          calls.add((method: req.method, path: req.url.path, query: req.url.query, body: json));
          Object reply = {'success': true};
          var status = 200;
          if (req.url.path == '/api/serial-anchors') reply = anchorReply == null ? {'success': true} : {'anchor': anchorReply};
          if (req.method == 'GET' && req.url.path == '/api/on-site/requests/duplicates') reply = {'duplicates': []};
          if (req.method == 'POST' && req.url.path == '/api/on-site/requests' && createFails != null) {
            status = createFails!.status;
            reply = createFails!.body;
          }
          return http.Response(jsonEncode(reply), status, headers: {'content-type': 'application/json'});
        }));

    Future<AppSession> pumpApp(WidgetTester tester, Widget home, {String role = 'firmAdmin', List<SingleChildWidget> extra = const []}) async {
      SharedPreferences.setMockInitialValues({});
      tester.view.physicalSize = const Size(900, 9000);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      final session = AppSession()
        ..api.token = 't'
        ..user = UserSession(id: 'u1', name: 'User', role: role);
      await session.queue.load('u1');
      await tester.pumpWidget(
        MultiProvider(
          providers: [ChangeNotifierProvider<AppSession>.value(value: session), ChangeNotifierProvider<OfflineQueue>.value(value: session.queue), ...extra],
          child: MaterialApp(theme: AppTheme.dark, home: home),
        ),
      );
      await tester.pump();
      return session;
    }

    Finder field(String label) => find.descendant(of: find.widgetWithText(ScField, label), matching: find.byType(TextField));

    // ---------------------------------------------------------- on-site ticket form

    Future<AppSession> ticketForm(WidgetTester tester, {Map<String, dynamic>? job}) async {
      final s = await pumpApp(tester, OnsiteTicketFormScreen(job: job, engineers: const [], contacts: const [], products: const []));
      return s;
    }

    Future<void> fill(WidgetTester tester, {String serial = 'C3003'}) async {
      Future<void> type(String label, String text) async {
        await tester.enterText(field(label), text);
        await tester.pump();
      }

      await type('Customer name *', 'Rahul');
      await type('Phone *', '9876543210');
      await type('Address *', '12 Main St');
      await type('Product *', 'Split AC');
      await type('Reported issue *', 'Not cooling');
      await type('Serial number', serial);
      await tester.pump(const Duration(milliseconds: 600));
      await tester.pump();
      await tester.pump();
    }

    testWidgets('on-site: a locked date shows read-only with its origin label and goes out as typed by the server', (tester) => withApi(() async {
      anchorReply = anchorJson();
      await ticketForm(tester);
      await fill(tester);
      expect(find.text('Purchase date (locked)'), findsOneWidget);
      expect(find.text('5 Feb 2026'), findsOneWidget);
      expect(find.textContaining('Locked: First registered on 5 Feb 2026'), findsOneWidget);
      final q = calls.firstWhere((c) => c.path == '/api/serial-anchors').query;
      expect(q, contains('serial=C3003'));
      expect(q, contains('jobKind=on_site'));
      // The locked tile does nothing when tapped (no date picker opens).
      await tester.tap(find.text('5 Feb 2026'));
      await tester.pump();
      expect(find.byType(DatePickerDialog), findsNothing);
      await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      final post = calls.singleWhere((c) => c.method == 'POST' && c.path == '/api/on-site/requests');
      expect((post.body['billingDetails'] as Map)['billingDate'], '2026-02-05');
    }));

    testWidgets('on-site: an inherited date shows the inheritance label and the chain of units', (tester) => withApi(() async {
      anchorReply = anchorJson(reason: 'inherited', kind: 'replacement', label: 'Inherited from serial A1001 via B2002', chain: ['A1001', 'B2002', 'C3003']);
      await ticketForm(tester);
      await fill(tester);
      expect(find.text('Purchase date (locked)'), findsOneWidget);
      expect(find.textContaining('Inherited from serial A1001 via B2002'), findsWidgets);
      expect(find.textContaining('A1001 → B2002 → C3003'), findsWidgets);
    }));

    testWidgets('on-site: no date on record makes the date required and blocks saving without one', (tester) => withApi(() async {
      anchorReply = anchorJson(state: 'none', date: null, locked: false, reason: null, label: '');
      final session = await ticketForm(tester);
      await fill(tester);
      expect(find.text('Purchase date *'), findsOneWidget);
      expect(find.textContaining('There is no "unknown" option'), findsOneWidget);
      await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
      await tester.pump();
      expect(session.toast.value?.message, contains('Enter the purchase date'));
      expect(calls.where((c) => c.method == 'POST'), isEmpty);
    }));

    testWidgets('on-site: the serial\'s only job can still fix its date', (tester) => withApi(() async {
      anchorReply = anchorJson(canEdit: true);
      await ticketForm(tester);
      await fill(tester);
      expect(find.text('Purchase date (locked)'), findsNothing);
      expect(find.text('Purchase date *'), findsOneWidget);
      expect(find.textContaining('You can still fix it here'), findsOneWidget);
      await tester.tap(find.text('Select the date'));
      await tester.pumpAndSettle();
      expect(find.byType(DatePickerDialog), findsOneWidget, reason: 'editable: the picker opens');
    }));

    testWidgets('on-site: with the anchor off or in shadow the field behaves exactly as before', (tester) => withApi(() async {
      anchorReply = anchorJson(mode: 'shadow');
      await ticketForm(tester);
      await fill(tester);
      expect(find.text('Purchase date'), findsOneWidget);
      expect(find.textContaining('Locked'), findsNothing);
      expect(find.textContaining('Optional, but the engineer'), findsOneWidget);
    }));

    testWidgets('on-site: an old server with no anchor endpoint changes nothing', (tester) => withApi(() async {
      anchorReply = null; // the mock answers {"success": true}
      await ticketForm(tester);
      await fill(tester);
      expect(find.text('Purchase date'), findsOneWidget);
    }));

    testWidgets('on-site: a firm admin sees Correct purchase date only when the server allows it', (tester) => withApi(() async {
      anchorReply = anchorJson(canCorrect: true);
      await ticketForm(tester);
      await fill(tester);
      expect(find.text('Correct purchase date'), findsOneWidget);
    }));

    testWidgets('on-site: a grandfathered serial shows the kept-cover label and a firm admin can mark it kept', (tester) => withApi(() async {
      anchorReply = {
        ...anchorJson(reason: 'grandfathered', canCorrect: true),
        'grandfathered': {'firstRegistrationDate': '2024-03-02', 'keptDate': '2024-11-20', 'monthsLost': 8, 'reviewed': false},
      };
      await ticketForm(tester);
      await fill(tester);
      expect(find.textContaining('Longer cover kept: first registered on 2 Mar 2024, cover kept from 20 Nov 2024'), findsWidgets);
      await tester.tap(find.byKey(const ValueKey('anchor-keep-longer-cover')));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      final post = calls.singleWhere((c) => c.path == '/api/firm-admin/serial-anchors/grandfathered/review');
      expect(post.body['serial'], 'C3003');
      expect(post.body['expectedVersion'], 4);
      expect(find.byKey(const ValueKey('anchor-keep-longer-cover')), findsNothing, reason: 'reviewed: the action goes');
    }));

    testWidgets('on-site: PURCHASE_DATE_REQUIRED from the server is shown as a clear message', (tester) => withApi(() async {
      createFails = (status: 400, body: {'error': 'Purchase date is required', 'code': 'PURCHASE_DATE_REQUIRED', 'serial': 'C3003'});
      final session = await ticketForm(tester);
      await fill(tester);
      await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      expect(session.toast.value?.message, contains('Enter the purchase date for serial C3003'));
      expect(session.toast.value?.error, isTrue);
    }));

    testWidgets('on-site: PURCHASE_DATE_INVALID from the server is shown as a clear message', (tester) => withApi(() async {
      createFails = (status: 400, body: {'error': 'bad', 'code': 'PURCHASE_DATE_INVALID'});
      final session = await ticketForm(tester);
      await fill(tester);
      await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      expect(session.toast.value?.message, contains('between 1 Jan 2000 and today'));
    }));

    // ---------------------------------------------------------- correction sheet

    testWidgets('correction: asks for a valid date and reason, then sends the version and the serial to correct', (tester) => withApi(() async {
      final anchor = SerialAnchor.fromJson(anchorJson(canCorrect: true, chain: ['A1001', 'C3003']));
      SerialAnchor? fresh;
      await pumpApp(
        tester,
        Scaffold(
          body: Builder(
            builder: (context) => TextButton(onPressed: () async => fresh = await showSerialAnchorCorrection(context, anchor), child: const Text('open')),
          ),
        ),
      );
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      expect(find.text('A1001'), findsOneWidget, reason: 'the sheet is titled with the serial the correction is made on');
      await tester.tap(find.widgetWithText(ScButton, 'Save correction'));
      await tester.pump();
      expect(find.byKey(const ValueKey('anchor-correct-error')), findsOneWidget);
      expect(calls.where((c) => c.method == 'POST'), isEmpty, reason: 'a missing reason is caught before sending');

      await tester.enterText(field('New purchase date'), '2026-01-15');
      await tester.enterText(field('Reason (10 to 300 characters)'), 'Invoice shows 15 Jan, not 5 Feb');
      anchorReply = null;
      await tester.tap(find.widgetWithText(ScButton, 'Save correction'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      final post = calls.singleWhere((c) => c.method == 'POST');
      expect(post.path, '/api/firm-admin/serial-anchors/correct');
      expect(post.body, {'serial': 'A1001', 'purchaseDate': '2026-01-15', 'reason': 'Invoice shows 15 Jan, not 5 Feb', 'expectedVersion': 4});
      await tester.pumpAndSettle();
      expect(fresh, isNotNull);
    }));

    // ---------------------------------------------------------- engineer warranty check

    Map<String, dynamic> warrantyJob() => {
          '_id': 'job1',
          'ticketId': 'OS-2026-0007',
          'customerDetails': {'name': 'Rahul'},
          'productDetails': {'serialNumber': 'C3003'},
          'suggestedWarrantyMonths': 12,
        };

    testWidgets('warranty check: an anchored serial\'s sale date is locked and the invoice and "no invoice" are not asked for', (tester) => withApi(() async {
      anchorReply = anchorJson(date: '2026-08-01');
      await pumpApp(tester, OnsiteWarrantyScreen(job: warrantyJob()), role: 'engineer');
      await tester.pumpAndSettle();
      expect(find.text('Date of sale (locked)'), findsOneWidget);
      expect(find.text('1 Aug 2026'), findsOneWidget);
      expect(find.text('The customer has no invoice'), findsNothing);
      final save = tester.widget<ScButton>(find.byType(ScButton).last);
      expect(save.onTap, isNotNull, reason: 'a fixed date needs no invoice photo');
      await tester.tap(find.text('1 Aug 2026'));
      await tester.pump();
      expect(find.byType(DatePickerDialog), findsNothing);
    }));

    testWidgets('warranty check: an undated serial needs the engineer\'s date and cannot be marked "no invoice"', (tester) => withApi(() async {
      anchorReply = anchorJson(state: 'undated', date: null, locked: false, reason: null, label: '');
      await pumpApp(tester, OnsiteWarrantyScreen(job: warrantyJob()), role: 'engineer');
      await tester.pumpAndSettle();
      expect(find.text('The customer has no invoice'), findsNothing);
      expect(find.textContaining('Required.'), findsOneWidget);
      expect(tester.widget<ScButton>(find.byType(ScButton).last).onTap, isNull);
    }));

    testWidgets('warranty check: with the anchor off everything is as before', (tester) => withApi(() async {
      anchorReply = anchorJson(mode: 'off');
      await pumpApp(tester, OnsiteWarrantyScreen(job: warrantyJob()), role: 'engineer');
      await tester.pumpAndSettle();
      expect(find.text('The customer has no invoice'), findsOneWidget);
      expect(find.text('Date of sale'), findsOneWidget);
    }));

    // ---------------------------------------------------------- RMA wizard

    Future<void> editWizard(WidgetTester tester, {Map<String, dynamic>? item}) async {
      final session = AppSession()
        ..api.token = 't'
        ..user = UserSession(id: 'u1', name: 'Admin', role: 'firmAdmin');
      await session.queue.load('u1');
      final d = FirmData(session, employeeMode: false)..loading = false;
      await pumpApp(
        tester,
        RequestWizardScreen(initial: {
          '_id': 'r1',
          'contactId': 'c1',
          'servicedProducts': [
            {
              'productName': 'Split AC',
              'modelNo': 'SA-15',
              'companyId': 'co1',
              'companyName': 'Cool Co',
              'items': [
                item ?? {'serialNumber': 'C3003', 'problemDescription': 'Noisy', 'purchaseDate': '2026-03-01T00:00:00.000Z', 'inWarranty': true, 'serviceCharge': 0},
              ],
            },
          ],
        }),
        extra: [ChangeNotifierProvider<FirmData>.value(value: d)],
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(PhosphorIconsRegular.notePencil));
      await tester.pumpAndSettle();
    }

    testWidgets('RMA wizard: a locked serial shows the anchored date read-only, asked for with the brand and job', (tester) => withApi(() async {
      anchorReply = anchorJson(reason: 'inherited', kind: 'replacement', label: 'Inherited from serial A1001 via B2002', chain: ['A1001', 'B2002', 'C3003']);
      await editWizard(tester);
      final q = calls.firstWhere((c) => c.path == '/api/serial-anchors').query;
      expect(q, allOf(contains('serial=C3003'), contains('companyId=co1'), contains('jobKind=rma'), contains('jobId=r1')));
      expect(find.text('Purchase date (locked)'), findsOneWidget);
      final box = tester.widget<TextField>(field('Purchase date (locked)'));
      expect(box.readOnly, isTrue);
      expect(box.controller!.text, '2026-02-05', reason: 'the anchored date replaces the stored one');
      expect(find.textContaining('Inherited from serial A1001 via B2002'), findsOneWidget);
      expect(find.textContaining('A1001 → B2002 → C3003'), findsOneWidget);
    }));

    testWidgets('RMA wizard (T-139): an edit sends previousSerialNumber for loaded items only', (tester) => withApi(() async {
      anchorReply = anchorJson(mode: 'off');
      await editWizard(tester);
      await tester.enterText(field('Serial number'), 'C3999');
      await tester.pump();
      await tester.tap(find.widgetWithText(ScButton, 'Save changes'));
      await tester.pumpAndSettle();
      final put = calls.singleWhere((c) => c.method == 'PUT');
      expect(put.path, '/api/employee/service-requests/r1');
      final item = ((put.body['servicedProducts'] as List).first['items'] as List).first as Map;
      expect(item['serialNumber'], 'C3999');
      expect(item['previousSerialNumber'], 'C3003');
    }));

    testWidgets('RMA wizard (WS-CR-003m): on edit an open item takes only the date; its warranty flag and charge stay', (tester) => withApi(() async {
      anchorReply = anchorJson();
      await editWizard(tester, item: {
        'serialNumber': 'C3003', 'problemDescription': 'Noisy', 'purchaseDate': '2020-01-01T00:00:00.000Z',
        'inWarranty': true, 'serviceCharge': 750, 'status': 'in_progress',
      });
      expect(tester.widget<TextField>(field('Purchase date (locked)')).controller!.text, '2026-02-05');
      // 2026-02-05 would be in warranty and free; the saved flag/charge must not be recomputed from the date.
      expect(tester.widget<TextField>(field('Charge (₹)')).controller!.text, '750');
    }));

    testWidgets('RMA wizard (WS-CR-003m): on edit a closed item keeps its own date, flag and charge', (tester) => withApi(() async {
      anchorReply = anchorJson();
      await editWizard(tester, item: {
        'serialNumber': 'C3003', 'problemDescription': 'Noisy', 'purchaseDate': '2020-01-01T00:00:00.000Z',
        'inWarranty': false, 'serviceCharge': 750, 'status': 'closed',
      });
      final box = tester.widget<TextField>(find.descendant(of: find.widgetWithText(ScField, 'Purchase date (locked)'), matching: find.byType(TextField)));
      expect(box.controller!.text, '2020-01-01', reason: 'a closed item is not re-dated');
      expect(tester.widget<TextField>(field('Charge (₹)')).controller!.text, '750');
    }));

    testWidgets('RMA wizard: the serial\'s only job can still fix the date', (tester) => withApi(() async {
      anchorReply = anchorJson(canEdit: true);
      await editWizard(tester);
      expect(tester.widget<TextField>(field('Purchase date *')).readOnly, isFalse);
      expect(tester.widget<TextField>(field('Purchase date *')).controller!.text, '2026-03-01', reason: 'an editable date is left as typed');
      expect(find.textContaining('You can still fix it here'), findsOneWidget);
    }));

    testWidgets('RMA wizard: a serial with no date on record requires one and offers no unknown option', (tester) => withApi(() async {
      anchorReply = anchorJson(state: 'none', date: null, locked: false, reason: null, label: '');
      await editWizard(tester);
      expect(find.text('Purchase date *'), findsOneWidget);
      expect(find.textContaining('There is no "unknown" option'), findsOneWidget);
      expect(tester.widget<TextField>(field('Purchase date *')).readOnly, isFalse);
    }));

    testWidgets('RMA wizard: with the anchor off the date field is the same free field as before', (tester) => withApi(() async {
      anchorReply = anchorJson(mode: 'off');
      await editWizard(tester);
      expect(tester.widget<TextField>(field('Purchase date *')).readOnly, isFalse);
      expect(find.textContaining('Locked'), findsNothing);
      expect(find.textContaining('Required.'), findsNothing);
    }));
  });
}
