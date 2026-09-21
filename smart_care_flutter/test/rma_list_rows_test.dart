import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/offline_queue.dart';
import 'package:smart_care_flutter/core/rma_row.dart';
import 'package:smart_care_flutter/core/session.dart';
import 'package:smart_care_flutter/dashboard/firm/firm_data.dart';
import 'package:smart_care_flutter/dashboard/firm/tabs/deleted_tab.dart';
import 'package:smart_care_flutter/dashboard/firm/tabs/requests_tab.dart';
import 'package:smart_care_flutter/theme/app_theme.dart';

/// An RMA in a list: the customer on top, the RMA code beneath.
void main() {
  group('the two lines', () {
    test('customer on top, the code and the product beneath', () {
      final l = rmaRowLines(code: '2026-BA3256', customer: 'ramesh', detail: 'Cp 4mp Ip Bullet Camera');
      expect(l.title, 'ramesh');
      expect(l.sub, '2026-BA3256 · Cp 4mp Ip Bullet Camera');
      expect(l.titleIsCode, isFalse);
    });

    test('with no detail the code stands alone beneath the customer', () {
      final l = rmaRowLines(code: '2026-BA3256', customer: 'ramesh');
      expect((l.title, l.sub), ('ramesh', '2026-BA3256'));
    });

    test('no customer name: the code is the heading, so a row is never headed by nothing', () {
      for (final blank in [null, '', '   ']) {
        final l = rmaRowLines(code: '2026-BA3256', customer: blank, detail: 'Camera');
        expect((l.title, l.sub, l.titleIsCode), ('2026-BA3256', 'Camera', true));
      }
    });

    test('a missing code does not leave a dangling separator', () {
      final l = rmaRowLines(code: null, customer: 'ramesh', detail: 'Camera');
      expect(l.sub, 'Camera');
    });
  });

  Future<FirmData> pump(WidgetTester tester, Widget tab, void Function(FirmData d) fill) async {
    SharedPreferences.setMockInitialValues({});
    tester.view.physicalSize = const Size(1000, 2400);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final session = AppSession()
      ..api.token = 't'
      ..user = UserSession(id: 'u1', name: 'Admin', role: 'firmAdmin');
    await session.queue.load('u1');
    final d = FirmData(session, employeeMode: false);
    fill(d);
    await tester.pumpWidget(
      MultiProvider(
        providers: [
          ChangeNotifierProvider<AppSession>.value(value: session),
          ChangeNotifierProvider<OfflineQueue>.value(value: session.queue),
          ChangeNotifierProvider<FirmData>.value(value: d),
        ],
        child: MaterialApp(theme: AppTheme.dark, home: tab),
      ),
    );
    await tester.pump();
    return d;
  }

  testWidgets('the RMAs list shows the customer name on top and the RMA code beneath', (tester) async {
    await pump(tester, const RequestsTab(), (d) {
      d.loading = false;
      d.serviceRequests = [
        {
          '_id': 'a',
          'rmaCode': '2026-BA3256',
          'status': 'in_for_service',
          'requesterInfo': {'name': 'ramesh'},
          'servicedProducts': [
            {'productName': 'Cp 4mp Ip Bullet Camera'},
            {'productName': 'Other'},
          ],
        },
        {'_id': 'b', 'rmaCode': '2026-ZZ0001', 'status': 'in_for_service', 'requesterInfo': {}, 'servicedProducts': []},
      ];
    });
    expect(find.text('ramesh'), findsOneWidget);
    expect(find.text('2026-BA3256 · Cp 4mp Ip Bullet Camera + 1 more'), findsOneWidget);
    expect(find.text('2026-BA3256'), findsNothing, reason: 'the code is no longer the heading');
    // A request without a customer name is still headed by something.
    expect(find.text('2026-ZZ0001'), findsOneWidget);
  });

  testWidgets('searching by RMA code still finds the RMA', (tester) async {
    await pump(tester, const RequestsTab(), (d) {
      d.loading = false;
      d.serviceRequests = [
        {'_id': 'a', 'rmaCode': '2026-BA3256', 'status': 'in_for_service', 'requesterInfo': {'name': 'ramesh'}, 'servicedProducts': []},
        {'_id': 'b', 'rmaCode': '2026-75928F', 'status': 'in_for_service', 'requesterInfo': {'name': 'Zoel India'}, 'servicedProducts': []},
      ];
    });
    await tester.enterText(find.byType(TextField).first, '75928f');
    await tester.pump();
    expect(find.text('Zoel India'), findsOneWidget);
    expect(find.text('ramesh'), findsNothing);
  });

  testWidgets('the deleted log shows the customer on top too', (tester) async {
    await pump(tester, const DeletedTab(), (d) {
      d.loading = false;
      d.deletionLogs = [
        {'rmaCode': '2026-DEL001', 'requesterName': 'Meera', 'deletedBy': 'Admin', 'deletedAt': '2026-09-01T10:00:00Z'},
      ];
    });
    expect(find.text('Meera'), findsOneWidget);
    expect(find.text('2026-DEL001'), findsOneWidget);
  });
}
