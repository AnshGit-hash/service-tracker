import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/session.dart';
import 'package:smart_care_flutter/dashboard/shared/onsite_parts_cards.dart';
import 'package:smart_care_flutter/theme/app_theme.dart';

Map<String, dynamic> job({String status = 'awaiting_part', Map<String, dynamic>? warranty, List<Map<String, dynamic>> parts = const []}) => {
  '_id': 'job1',
  'ticketId': 'OS-2026-0007',
  'status': status,
  'warranty': warranty,
  'partRequests': parts,
};

Map<String, dynamic> inWarranty({Map<String, dynamic>? override}) => {
  'decision': 'in_warranty',
  'reasons': <String>[],
  'saleDate': '2026-03-01T00:00:00.000Z',
  'warrantyMonths': 12,
  'expiresOn': '2027-03-01T00:00:00.000Z',
  'exclusions': <String>[],
  'override': override,
};

Map<String, dynamic> outOfWarranty() => {
  'decision': 'out_of_warranty',
  'reasons': ['water_damage', 'expired'],
  'saleDate': '2024-01-01T00:00:00.000Z',
  'warrantyMonths': 12,
  'expiresOn': '2025-01-01T00:00:00.000Z',
  'exclusions': ['water_damage'],
  'invoiceUrl': 'https://storage.example/smart-care/onsite/inv.jpg',
  'evidencePhotos': ['https://storage.example/smart-care/onsite/e1.jpg'],
  'override': null,
};

Map<String, dynamic> part(String status, {Map<String, dynamic>? quote, String? cancelReason}) => {
  '_id': 'part1',
  'status': status,
  'items': [
    {'name': 'Compressor', 'quantity': 1},
    {'name': 'Capacitor', 'quantity': 2},
  ],
  'notes': 'urgent',
  'photos': <String>[],
  'requestedAt': '2026-09-20T05:00:00.000Z',
  'quote': quote,
  'cancelReason': cancelReason,
};

Map<String, dynamic> quote({num parts = 1500, num service = 300, num collect = 1800, bool manual = false}) => {'partsCost': parts, 'serviceCharge': service, 'collectFromCustomer': collect, 'manualAmount': manual};

Future<void> show(WidgetTester tester, Widget child) async {
  SharedPreferences.setMockInitialValues({});
  await tester.pumpWidget(
    ChangeNotifierProvider(
      create: (_) => AppSession(),
      child: MaterialApp(theme: AppTheme.dark, home: Scaffold(body: SingleChildScrollView(child: Padding(padding: const EdgeInsets.all(16), child: child)))),
    ),
  );
  await tester.pump();
}

void main() {
  group('warranty card', () {
    testWidgets('nothing shows until the engineer has checked the warranty', (tester) async {
      await show(tester, OnsiteWarrantyCard(job: job(), canOverride: true, onChanged: () {}));
      expect(find.text('Warranty'), findsNothing);
    });

    testWidgets('in warranty: decision, dates and no reasons', (tester) async {
      await show(tester, OnsiteWarrantyCard(job: job(warranty: inWarranty()), canOverride: false, onChanged: () {}));
      expect(find.text('Warranty'), findsOneWidget);
      expect(find.text('In warranty'), findsOneWidget);
      expect(find.text('12 months'), findsOneWidget);
      expect(find.text('Because'), findsNothing);
      expect(find.text('Change warranty decision'), findsNothing, reason: 'the engineer can\'t change it');
    });

    testWidgets('out of warranty: the reasons are spelled out, and the office can change the decision', (tester) async {
      await show(tester, OnsiteWarrantyCard(job: job(warranty: outOfWarranty()), canOverride: true, onChanged: () {}));
      expect(find.text('Out of warranty'), findsOneWidget);
      expect(find.text('Water damage, Warranty period over'), findsOneWidget);
      expect(find.text('Change warranty decision'), findsOneWidget);
    });

    testWidgets('an office override wins and shows its reason', (tester) async {
      final w = inWarranty(override: {'decision': 'out_of_warranty', 'reason': 'Power surge', 'at': '2026-09-20T06:00:00.000Z'});
      await show(tester, OnsiteWarrantyCard(job: job(warranty: w), canOverride: true, onChanged: () {}));
      expect(find.text('Out of warranty'), findsOneWidget, reason: 'the decision that counts');
      expect(find.text('Checked by engineer'), findsOneWidget);
      expect(find.textContaining('The office declined the warranty: Power surge'), findsOneWidget);
    });
  });

  group('part requests: the office', () {
    Future<void> office(WidgetTester tester, Map<String, dynamic> p, {Map<String, dynamic>? warranty}) =>
        show(tester, OnsitePartsCard(job: job(warranty: warranty ?? inWarranty(), parts: [p]), isEngineer: false, onChanged: () {}));

    testWidgets('nothing shows when there are no part requests', (tester) async {
      await show(tester, OnsitePartsCard(job: job(), isEngineer: false, onChanged: () {}));
      expect(find.text('Part requests'), findsNothing);
    });

    testWidgets('a new request needs pricing: price it or cancel it', (tester) async {
      await office(tester, part('requested'));
      expect(find.text('Needs pricing'), findsOneWidget);
      expect(find.text('Compressor'), findsOneWidget);
      expect(find.text('Capacitor  ×2'), findsOneWidget);
      expect(find.text('urgent'), findsOneWidget);
      expect(find.text('Price the part'), findsOneWidget);
      expect(find.text('Mark as sent to the engineer'), findsNothing);
      expect(find.text('Cancel request'), findsOneWidget);
    });

    testWidgets('a priced request can be re-priced, sent or cancelled, and shows what to collect', (tester) async {
      await office(tester, part('quoted', quote: quote()), warranty: outOfWarranty());
      expect(find.text('Priced'), findsOneWidget);
      expect(find.text('₹1,500'), findsOneWidget);
      expect(find.text('₹300'), findsOneWidget);
      expect(find.text('₹1,800'), findsOneWidget);
      expect(find.text('Change the price'), findsOneWidget);
      expect(find.text('Mark as sent to the engineer'), findsOneWidget);
      expect(find.text('Cancel request'), findsOneWidget);
    });

    testWidgets('a sent request can only be cancelled', (tester) async {
      await office(tester, part('sent', quote: quote()));
      expect(find.text('Sent'), findsOneWidget);
      expect(find.text('Change the price'), findsNothing);
      expect(find.text('Mark as sent to the engineer'), findsNothing);
      expect(find.text('Cancel request'), findsOneWidget);
    });

    testWidgets('finished requests have no buttons; a cancelled one shows why', (tester) async {
      await show(tester, OnsitePartsCard(job: job(status: 'work_in_progress', warranty: inWarranty(), parts: [part('cancelled', cancelReason: 'Part discontinued'), part('received', quote: quote())]), isEngineer: false, onChanged: () {}));
      expect(find.text('Received'), findsOneWidget);
      expect(find.text('Cancelled'), findsOneWidget);
      expect(find.text('Cancelled: Part discontinued'), findsOneWidget);
      expect(find.text('Price the part'), findsNothing);
      expect(find.text('Cancel request'), findsNothing);
    });

    testWidgets('pricing sheet, out of warranty: the amount to collect is parts + service and follows the inputs', (tester) async {
      await office(tester, part('requested'), warranty: outOfWarranty());
      await tester.tap(find.text('Price the part'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Out of warranty: the customer pays parts + service.'), findsOneWidget);

      final fields = find.byType(TextField);
      await tester.enterText(fields.at(0), '1500');
      await tester.enterText(fields.at(1), '300');
      await tester.pump();
      expect(tester.widget<TextField>(fields.at(2)).controller!.text, '1800');

      await tester.enterText(fields.at(0), '2000');
      await tester.pump();
      expect(tester.widget<TextField>(fields.at(2)).controller!.text, '2300', reason: 'follows until the office types its own');

      await tester.enterText(fields.at(2), '250');
      await tester.pump();
      await tester.enterText(fields.at(0), '3000');
      await tester.pump();
      expect(tester.widget<TextField>(fields.at(2)).controller!.text, '250', reason: 'a typed amount sticks');
      expect(find.text('Use the warranty rule again'), findsOneWidget);
      await tester.tap(find.text('Use the warranty rule again'));
      await tester.pump();
      expect(tester.widget<TextField>(fields.at(2)).controller!.text, '3300');
    });

    testWidgets('pricing sheet, in warranty: nothing to collect', (tester) async {
      await office(tester, part('requested'));
      await tester.tap(find.text('Price the part'));
      await tester.pumpAndSettle();
      expect(find.textContaining('In warranty: the customer pays nothing'), findsOneWidget);
      final fields = find.byType(TextField);
      await tester.enterText(fields.at(0), '1500');
      await tester.enterText(fields.at(1), '300');
      await tester.pump();
      expect(tester.widget<TextField>(fields.at(2)).controller!.text, '0');
    });

    testWidgets('pricing sheet: the approve button waits for a valid part cost', (tester) async {
      await office(tester, part('requested'), warranty: outOfWarranty());
      await tester.tap(find.text('Price the part'));
      await tester.pumpAndSettle();
      // Empty part cost: submitting does nothing (sheet stays open).
      await tester.tap(find.text('Approve and tell the engineer'));
      await tester.pump();
      expect(find.text('Price the part'), findsWidgets);
      await tester.enterText(find.byType(TextField).at(0), 'abc');
      await tester.pump();
      await tester.tap(find.text('Approve and tell the engineer'));
      await tester.pump();
      expect(find.text('Part cost (₹)'), findsOneWidget, reason: 'still open with a bad amount');
    });
  });

  group('part requests: the engineer', () {
    Future<void> engineer(WidgetTester tester, Map<String, dynamic> p) => show(tester, OnsitePartsCard(job: job(warranty: outOfWarranty(), parts: [p]), isEngineer: true, onChanged: () {}));

    testWidgets('waiting for the office: can withdraw, nothing else', (tester) async {
      await engineer(tester, part('requested'));
      expect(find.text('Waiting for the office'), findsOneWidget);
      expect(find.text('Withdraw request'), findsOneWidget);
      expect(find.text('Part received: resume work'), findsNothing);
      expect(find.text('Price the part'), findsNothing);
    });

    testWidgets('approved: told how much to collect, can mark the part received, can no longer withdraw', (tester) async {
      await engineer(tester, part('quoted', quote: quote()));
      expect(find.text('Approved'), findsOneWidget);
      expect(find.text('Collect ₹1,800 from the customer.'), findsOneWidget);
      expect(find.text('Part received: resume work'), findsOneWidget);
      expect(find.text('Withdraw request'), findsNothing);
    });

    testWidgets('in warranty the engineer is told there is nothing to collect', (tester) async {
      await show(tester, OnsitePartsCard(job: job(warranty: inWarranty(), parts: [part('sent', quote: quote(collect: 0))]), isEngineer: true, onChanged: () {}));
      expect(find.text('Sent to you'), findsOneWidget);
      expect(find.text('Nothing to collect from the customer (warranty).'), findsOneWidget);
      expect(find.text('Part received: resume work'), findsOneWidget);
    });
  });
}
