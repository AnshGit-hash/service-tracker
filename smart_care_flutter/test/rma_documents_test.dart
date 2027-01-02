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
import 'package:smart_care_flutter/theme/app_theme.dart';
import 'package:smart_care_flutter/theme/ph_icons.dart';
import 'package:smart_care_flutter/widgets/common.dart';
import 'package:smart_care_flutter/widgets/pdf_viewer_screen.dart';

/// The PDFs of an RMA: viewable from the page itself, and the "update the contact's other PDFs" button.
void main() {
  const slip = 'https://storage.smarttcare.com/smart-care/slips/2026-BA3256.pdf';
  const challan = 'https://storage.smarttcare.com/smart-care/delivery-challans/2026-BA3256.pdf';

  Map<String, dynamic> rma({String? rmaSlipUrl = slip, String? finalChallanUrl, String? contactId = 'c1'}) => {
        '_id': 'r1',
        'rmaCode': '2026-BA3256',
        'status': 'in_for_service',
        'contactId': contactId,
        'rmaSlipUrl': rmaSlipUrl,
        'finalChallanUrl': finalChallanUrl,
        'requesterInfo': {'name': 'Meera Sharma', 'phone': '9822222222', 'type': 'customer'},
        'servicedProducts': <dynamic>[],
        'statusUpdates': <dynamic>[],
        'serviceCenterStatusUpdates': <dynamic>[],
        'payments': <dynamic>[],
        'createdAt': '2026-09-01T10:00:00',
      };

  final posts = <({String path, Map<String, dynamic> body})>[];
  ({int status, Map<String, dynamic> body}) refreshReply = (status: 200, body: {'message': 'Successfully updated PDFs for 2 other service requests.'});
  var current = <String, dynamic>{};

  /// Runs [body] with the mock API in place. The session must be made inside it: the API client picks up
  /// its HTTP client when it is created.
  Future<void> withApi(Map<String, dynamic> request, Future<void> Function() body) {
    current = request;
    posts.clear();
    return http.runWithClient(body, () => MockClient((req) async {
          final json = {'content-type': 'application/json'};
          if (req.method == 'GET' && req.url.path == '/api/employee/service-requests/r1') return http.Response(jsonEncode(current), 200, headers: json);
          if (req.method == 'POST' && req.url.path == '/api/employee/service-requests/bulk-update-pdfs') {
            posts.add((path: req.url.path, body: Map<String, dynamic>.from(jsonDecode(req.body) as Map)));
            return http.Response(jsonEncode(refreshReply.body), refreshReply.status, headers: json);
          }
          return http.Response('nope', 404); // the viewer's own download lands here: only the screen matters
        }));
  }

  Future<AppSession> open(WidgetTester tester) async {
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
        child: MaterialApp(theme: AppTheme.dark, home: const RequestDetailScreen(id: 'r1')),
      ),
    );
    await tester.pump();
    await tester.pump();
    return session;
  }

  Finder headerPdfIcon() => find.descendant(of: find.byType(AppHeader), matching: find.byIcon(PhosphorIconsRegular.filePdf));

  testWidgets('the RMA slip is a button in the page, and opens inside the app', (tester) => withApi(rma(), () async {
        await open(tester);
        expect(find.text('View RMA slip'), findsOneWidget);
        expect(find.text('View delivery challan'), findsNothing, reason: 'nothing has been closed, so there is no delivery challan');
        await tester.tap(find.text('View RMA slip'));
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 400));
        final viewer = tester.widget<PdfViewerScreen>(find.byType(PdfViewerScreen));
        expect(viewer.url, slip);
        expect(viewer.title, 'RMA slip');
      }));

  testWidgets('each payment says who took it, when the server sends the name', (tester) => withApi({
        ...rma(),
        'payments': [
          {'amount': 620, 'paymentMode': 'cash', 'collectedAt': '2027-01-02T10:00:00', 'collectedByName': 'Anita Sharma'},
          {'amount': 350, 'paymentMode': 'upi', 'collectedAt': '2027-01-03T10:00:00'},
        ],
      }, () async {
        await open(tester);
        expect(find.text('02/01/2027, by Anita Sharma'), findsOneWidget);
        expect(find.text('03/01/2027'), findsOneWidget);
      }));

  testWidgets('a closed RMA shows both PDFs', (tester) => withApi(rma(finalChallanUrl: challan), () async {
        await open(tester);
        expect(find.text('View RMA slip'), findsOneWidget);
        expect(find.text('View delivery challan'), findsOneWidget);
        await tester.tap(find.text('View delivery challan'));
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 400));
        expect(tester.widget<PdfViewerScreen>(find.byType(PdfViewerScreen)).url, challan);
      }));

  testWidgets('both PDF buttons fit side by side on a narrow phone', (tester) => withApi(rma(finalChallanUrl: challan), () async {
        await open(tester);
        tester.view.physicalSize = const Size(720, 1600); // 360 logical points wide
        await tester.pump();
        expect(tester.takeException(), isNull, reason: 'no overflow stripe');
        final slipBox = tester.getRect(find.text('View RMA slip'));
        final challanBox = tester.getRect(find.text('View delivery challan'));
        expect(slipBox.right, lessThan(challanBox.left));
        expect(challanBox.right, lessThanOrEqualTo(360));
      }));

  testWidgets('an RMA with no PDF shows no dead buttons, and the header icon says so', (tester) => withApi(rma(rmaSlipUrl: null), () async {
        await open(tester);
        expect(find.text('View RMA slip'), findsNothing);
        await tester.tap(headerPdfIcon());
        await tester.pumpAndSettle();
        expect(find.text('No PDF has been made for this request yet.'), findsOneWidget);
      }));

  testWidgets('the header icon lists the PDFs there are, and a tap opens one', (tester) => withApi(rma(finalChallanUrl: challan), () async {
        await open(tester);
        await tester.tap(headerPdfIcon());
        await tester.pumpAndSettle();
        expect(find.text('Documents'), findsOneWidget);
        expect(find.text('View RMA slip'), findsNWidgets(2), reason: 'one in the page, one in the sheet');
        await tester.tap(find.text('View delivery challan').last);
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 400));
        expect(tester.widget<PdfViewerScreen>(find.byType(PdfViewerScreen)).url, challan);
      }));

  group('updating the contact\'s other PDFs', () {
    Future<void> openDialog(WidgetTester tester) async {
      final button = find.text('Update this contact\'s other RMA PDFs');
      await tester.ensureVisible(button);
      await tester.tap(button);
      await tester.pumpAndSettle();
    }

    testWidgets('says what it does, and asks first', (tester) => withApi(rma(), () async {
          await open(tester);
          expect(find.textContaining('rebuilds the RMA slips of their other requests'), findsOneWidget);
          await openDialog(tester);
          expect(find.text('Update their other PDFs?'), findsOneWidget);
          expect(find.textContaining('Meera Sharma'), findsWidgets);
          await tester.tap(find.text('Cancel'));
          await tester.pumpAndSettle();
          expect(posts, isEmpty, reason: 'cancelling does nothing');
        }));

    testWidgets('sends this contact and this request, and shows the server\'s own answer', (tester) {
      refreshReply = (status: 200, body: {'message': 'Successfully updated PDFs for 2 other service requests.'});
      return withApi(rma(), () async {
        final session = await open(tester);
        await openDialog(tester);
        await tester.tap(find.text('Update'));
        await tester.pumpAndSettle();
        expect(posts.single.body, {'contactId': 'c1', 'currentServiceId': 'r1'});
        expect(session.toast.value?.message, 'Successfully updated PDFs for 2 other service requests.');
        expect(session.toast.value?.error, isFalse);
      });
    });

    testWidgets('a server failure is shown as an error, not swallowed', (tester) {
      refreshReply = (status: 500, body: {'error': 'Could not find firm or contact details.'});
      return withApi(rma(), () async {
        final session = await open(tester);
        await openDialog(tester);
        await tester.tap(find.text('Update'));
        await tester.pumpAndSettle();
        expect(session.toast.value?.message, 'Could not find firm or contact details.');
        expect(session.toast.value?.error, isTrue);
      });
    });

    testWidgets('an RMA with no contact cannot use it', (tester) => withApi(rma(contactId: null), () async {
          await open(tester);
          final button = find.text('Update this contact\'s other RMA PDFs');
          await tester.ensureVisible(button);
          await tester.tap(button);
          await tester.pumpAndSettle();
          expect(find.text('Update their other PDFs?'), findsNothing);
        }));
  });
}
