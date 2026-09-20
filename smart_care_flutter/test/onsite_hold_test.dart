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
import 'package:smart_care_flutter/dashboard/shared/onsite_detail_screen.dart';
import 'package:smart_care_flutter/theme/app_theme.dart';
import 'package:smart_care_flutter/widgets/common.dart';

/// Puts a job on hold from the real job screen and checks the request that goes out.
void main() {
  final received = <({String method, String path, Map<String, dynamic> body})>[];

  setUp(received.clear);

  /// Runs a test body with every HTTP call answered (and recorded) locally.
  Future<void> withApi(Future<void> Function() body) => http.runWithClient(body, () => MockClient((req) async {
        received.add((method: req.method, path: req.url.path, body: req.body.isEmpty ? <String, dynamic>{} : Map<String, dynamic>.from(jsonDecode(req.body) as Map)));
        return http.Response(jsonEncode({'success': true}), 200, headers: {'content-type': 'application/json'});
      }));

  Map<String, dynamic> job({String status = 'work_in_progress', String? holdReason}) => <String, dynamic>{
    '_id': 'job1',
    'ticketId': 'OS-2026-0011',
    'status': status,
    'customerDetails': <String, dynamic>{'name': 'Rahul', 'phone': '9876543210', 'address': '12 Main St'},
    'productDetails': <String, dynamic>{'name': 'Split AC', 'problemDescription': 'Not cooling'},
    'closureDetails': <String, dynamic>{'holdReason': ?holdReason},
  };

  Future<AppSession> open(WidgetTester tester, {required String role, required Map<String, dynamic> j}) async {
    SharedPreferences.setMockInitialValues({});
    tester.view.physicalSize = const Size(1000, 3000);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final session = AppSession()
      ..api.token = 't'
      ..user = UserSession(id: 'u1', name: 'User', role: role);
    await session.queue.load('u1');
    await tester.pumpWidget(
      MultiProvider(
        providers: [ChangeNotifierProvider<AppSession>.value(value: session), ChangeNotifierProvider<OfflineQueue>.value(value: session.queue)],
        child: MaterialApp(theme: AppTheme.dark, home: OnsiteDetailScreen(job: j)),
      ),
    );
    await tester.pump();
    return session;
  }

  Future<void> settleIo(WidgetTester tester) async {
    await tester.pump(const Duration(milliseconds: 50));
    await tester.pump();
  }

  testWidgets('engineer: Hold asks why first; an empty reason is refused and nothing is sent', (tester) => withApi(() async {
    await open(tester, role: 'engineer', j: job());
    await tester.tap(find.text('Hold'));
    await tester.pumpAndSettle();
    expect(find.text('Put on hold'), findsWidgets);
    expect(find.textContaining('Reason *'), findsOneWidget);

    await tester.tap(find.widgetWithText(ScButton, 'Put on hold'));
    await tester.pump();
    expect(find.text('Reason is required.'), findsOneWidget);
    await settleIo(tester);
    expect(received, isEmpty, reason: 'no reason, no request');
  }));

  testWidgets('engineer: the reason box is focused straight away, so the keyboard is already up', (tester) => withApi(() async {
    await open(tester, role: 'engineer', j: job());
    await tester.tap(find.text('Hold'));
    await tester.pumpAndSettle();
    expect(tester.testTextInput.isVisible, isTrue);
  }));

  testWidgets('engineer: with a reason, the hold is sent with it', (tester) => withApi(() async {
    await open(tester, role: 'engineer', j: job());
    await tester.tap(find.text('Hold'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).last, '  Customer not home  ');
    await tester.tap(find.widgetWithText(ScButton, 'Put on hold'));
    await tester.pump();
    await settleIo(tester);

    expect(received.length, 1);
    expect(received.single.method, 'POST');
    expect(received.single.path, '/api/on-site/requests/job1/status');
    expect(received.single.body, {'status': 'on_hold', 'holdReason': 'Customer not home'});
  }));

  testWidgets('engineer: backing out of the reason sheet holds nothing', (tester) => withApi(() async {
    await open(tester, role: 'engineer', j: job());
    await tester.tap(find.text('Hold'));
    await tester.pumpAndSettle();
    await tester.tapAt(const Offset(20, 60)); // dismiss the sheet
    await tester.pumpAndSettle();
    await settleIo(tester);
    expect(received, isEmpty);
  }));

  testWidgets('engineer: Resume needs no reason', (tester) => withApi(() async {
    await open(tester, role: 'engineer', j: job(status: 'on_hold', holdReason: 'Customer not home'));
    await tester.tap(find.text('Resume work'));
    await tester.pump();
    await settleIo(tester);
    expect(received.single.body, {'status': 'work_in_progress'});
  }));

  testWidgets('the reason is shown on a held job', (tester) => withApi(() async {
    await open(tester, role: 'engineer', j: job(status: 'on_hold', holdReason: 'Waiting for access to the roof'));
    expect(find.text('On hold: Waiting for access to the roof'), findsOneWidget);
  }));

  testWidgets('a job held before reasons were required just shows no reason', (tester) => withApi(() async {
    await open(tester, role: 'firmAdmin', j: job(status: 'on_hold'));
    expect(find.textContaining('On hold:'), findsNothing);
  }));

  testWidgets('office: Update status → On hold asks for a reason and is sent with POST (the route has no PATCH)', (tester) => withApi(() async {
    await open(tester, role: 'firmAdmin', j: job());
    await tester.tap(find.text('Update status'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('on_hold'));
    await tester.pump();
    await tester.tap(find.widgetWithText(ScButton, 'Save'));
    await tester.pumpAndSettle();

    // No notes were typed, so it asks why.
    expect(find.text('Put on hold'), findsWidgets);
    await tester.enterText(find.byType(TextField).last, 'Customer asked to reschedule');
    await tester.tap(find.widgetWithText(ScButton, 'Put on hold'));
    await tester.pump();
    await settleIo(tester);

    expect(received.length, 1);
    expect(received.single.method, 'POST');
    expect(received.single.path, '/api/on-site/requests/job1/status');
    expect(received.single.body, {'status': 'on_hold', 'notes': 'Customer asked to reschedule', 'holdReason': 'Customer asked to reschedule'});
  }));

  testWidgets('office: notes typed with On hold are used as the reason', (tester) => withApi(() async {
    await open(tester, role: 'firmAdmin', j: job());
    await tester.tap(find.text('Update status'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('on_hold'));
    await tester.pump();
    await tester.enterText(find.byType(TextField).last, 'Waiting for the customer');
    await tester.tap(find.widgetWithText(ScButton, 'Save'));
    await tester.pump();
    await settleIo(tester);
    expect(received.single.body, {'status': 'on_hold', 'notes': 'Waiting for the customer', 'holdReason': 'Waiting for the customer'});
  }));

  testWidgets('office: other status changes need no reason', (tester) => withApi(() async {
    await open(tester, role: 'firmAdmin', j: job());
    await tester.tap(find.text('Update status'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('cancelled'));
    await tester.pump();
    await tester.tap(find.widgetWithText(ScButton, 'Save'));
    await tester.pump();
    await settleIo(tester);
    expect(received.single.body, {'status': 'cancelled', 'notes': ''});
  }));

  group("escalate to the firm is the office's button", () {
    for (final status in ['assigned', 'work_in_progress', 'on_hold', 'awaiting_part', 'engineer_en_route']) {
      testWidgets('engineer never sees it ($status)', (tester) => withApi(() async {
        await open(tester, role: 'engineer', j: job(status: status));
        expect(find.textContaining('Escalate'), findsNothing);
      }));
    }

    for (final role in ['firmAdmin', 'employee']) {
      testWidgets('$role can escalate and it is sent to the escalate route', (tester) => withApi(() async {
        await open(tester, role: role, j: job());
        await tester.tap(find.text('Escalate to the firm'));
        await tester.pumpAndSettle();
        await tester.enterText(find.byType(TextField).first, 'Needs the workshop');
        await tester.tap(find.widgetWithText(ScButton, 'Escalate'));
        await tester.pump();
        await settleIo(tester);
        expect(received.single.path, '/api/on-site/requests/job1/escalate');
        expect(received.single.body['reason'], 'Needs the workshop');
      }));
    }
  });
}
