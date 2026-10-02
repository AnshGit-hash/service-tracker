import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/onsite_billing.dart';
import 'package:smart_care_flutter/core/session.dart';
import 'package:smart_care_flutter/dashboard/shared/onsite_close_screen.dart';
import 'package:smart_care_flutter/dashboard/shared/onsite_parts_cards.dart';
import 'package:smart_care_flutter/theme/app_theme.dart';
import 'package:smart_care_flutter/widgets/common.dart';

Map<String, dynamic> received(List<String> items, num parts, num service, num collect) => {
  '_id': 'p${items.first}',
  'status': 'received',
  'items': [for (final i in items) {'name': i, 'quantity': i == 'Capacitor' ? 2 : 1}],
  'quote': {'partsCost': parts, 'serviceCharge': service, 'collectFromCustomer': collect},
};

Map<String, dynamic> job({String? warranty, Map<String, dynamic>? override, List<Map<String, dynamic>> parts = const []}) => <String, dynamic>{
  '_id': 'job1',
  'ticketId': 'OS-2026-0009',
  'customerDetails': <String, dynamic>{'name': 'Rahul', 'phone': '9876543210'},
  'warranty': warranty == null ? null : <String, dynamic>{'decision': warranty, 'override': override},
  'partRequests': parts,
};

void main() {
  // The same cases as the server's checks (scripts/check-onsite-closing.ts).
  group('billing rules', () {
    test('no parts and no warranty check: nothing is due, whatever was typed', () {
      final b = computeBilling(job(), serviceCharge: 500);
      expect(b.amountDue, 0);
      expect(b.fromParts, isFalse);
      expect(b.warranty, isNull);
    });

    test('in warranty: nothing is due', () => expect(computeBilling(job(warranty: 'in_warranty'), serviceCharge: 500).amountDue, 0));

    test('out of warranty: the engineer\'s service charge is due; a negative one is treated as 0', () {
      expect(computeBilling(job(warranty: 'out_of_warranty'), serviceCharge: 500).amountDue, 500);
      expect(computeBilling(job(warranty: 'out_of_warranty'), serviceCharge: -5).amountDue, 0);
    });

    test('a parts job is billed as the office approved, whatever the engineer types', () {
      final b = computeBilling(job(warranty: 'out_of_warranty', parts: [received(['Compressor', 'Capacitor'], 1500, 300, 1800)]), serviceCharge: 999);
      expect(b.fromParts, isTrue);
      expect(b.amountDue, 1800);
      expect(b.partsCost, 1500);
      expect(b.serviceCharge, 300);
      expect(b.parts.map((p) => p.name), ['Compressor', 'Capacitor']);
    });

    test('a parts job in warranty: nothing due but the cost is known; a goodwill amount is what is due', () {
      final w = computeBilling(job(warranty: 'in_warranty', parts: [received(['Fan'], 900, 100, 0)]));
      expect(w.amountDue, 0);
      expect(w.partsCost, 900);
      expect(computeBilling(job(warranty: 'in_warranty', parts: [received(['Fan'], 900, 100, 250)])).amountDue, 250);
    });

    test('several received parts add up (rounded); cancelled and unreceived ones are ignored', () {
      final b = computeBilling(job(warranty: 'out_of_warranty', parts: [
        received(['A'], 100.1, 10, 110.1),
        received(['B'], 200.2, 20, 220.2),
        {'status': 'cancelled', 'quote': {'partsCost': 999, 'serviceCharge': 9, 'collectFromCustomer': 999}},
        {'status': 'quoted', 'quote': {'partsCost': 999, 'serviceCharge': 9, 'collectFromCustomer': 999}},
      ]));
      expect(b.amountDue, 330.3);
      expect(b.partsCost, 300.3);
      expect(b.parts.length, 2);
    });

    test('the office\'s override decides which warranty applies', () {
      expect(computeBilling(job(warranty: 'out_of_warranty', override: {'decision': 'in_warranty'}), serviceCharge: 500).amountDue, 0);
    });
  });

  group('payment rules', () {
    String? p({double due = 500, String? mode = 'cash', double? collected = 500, String notes = '', bool shot = false}) => paymentProblem(amountDue: due, mode: mode, amountCollected: collected, notes: notes, hasScreenshot: shot);

    test('nothing due: nothing to record', () => expect(p(due: 0, collected: null, mode: null), isNull));
    test('a mode and an amount are needed', () {
      expect(p(mode: null), 'Choose cash or online.');
      expect(p(mode: 'card'), 'Choose cash or online.');
      expect(p(collected: null), 'Enter the amount collected.');
      expect(p(collected: -1), 'Enter the amount collected.');
    });
    test('cash in full is fine; more than due is not', () {
      expect(p(), isNull);
      expect(p(collected: 501), contains("can't be more than"));
    });
    test('collecting less needs a reason', () {
      expect(p(collected: 300), contains('Say why'));
      expect(p(collected: 300, notes: 'ab'), contains('Say why'));
      expect(p(collected: 300, notes: 'Pays Friday'), isNull);
      expect(p(collected: 0, notes: 'Not home'), isNull);
    });
    test('online needs a screenshot when money was collected', () {
      expect(p(mode: 'online'), contains('screenshot'));
      expect(p(mode: 'online', shot: true), isNull);
      expect(p(mode: 'online', collected: 0, notes: 'Payment failed'), isNull);
    });
  });

  group('closing screen', () {
    Future<void> open(WidgetTester tester, Map<String, dynamic> j, {String? role}) async {
      SharedPreferences.setMockInitialValues({});
      tester.view.physicalSize = const Size(1000, 6000);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      final session = AppSession();
      if (role != null) session.user = UserSession(id: 'u1', name: 'User', role: role);
      await tester.pumpWidget(ChangeNotifierProvider.value(value: session, child: MaterialApp(theme: AppTheme.dark, home: OnsiteCloseScreen(job: j))));
      await tester.pump();
    }

    ScButton mainButton(WidgetTester tester) => tester.widget<ScButton>(find.byType(ScButton).last);
    /// The text field of the ScField with this label.
    TextField field(WidgetTester tester, String label) => tester.widget<TextField>(find.descendant(of: find.ancestor(of: find.text(label), matching: find.byType(ScField)), matching: find.byType(TextField)));

    testWidgets('a parts job shows the office\'s figures, the parts, and a payment section for the full amount', (tester) async {
      await open(tester, job(warranty: 'out_of_warranty', parts: [received(['Compressor', 'Capacitor'], 1500, 300, 1800)]));
      expect(find.text('₹1,500'), findsOneWidget);
      expect(find.text('₹300'), findsOneWidget);
      expect(find.text('₹1,800'), findsWidgets);
      expect(find.textContaining('Parts replaced: Compressor, Capacitor ×2'), findsOneWidget);
      expect(find.text('Service charge (₹)'), findsNothing, reason: 'the engineer can\'t add a charge');
      expect(find.text('Amount due  ₹1,800'), findsOneWidget);
      expect(field(tester, 'Amount collected (₹)').controller!.text, '1800', reason: 'starts from the full amount');
    });

    testWidgets('warranty not checked: no charge, and a way to check it', (tester) async {
      await open(tester, job());
      expect(find.textContaining('No charge for this visit'), findsOneWidget);
      expect(find.text('Check warranty'), findsOneWidget);
      expect(find.text('PAYMENT'), findsNothing);
    });

    testWidgets('in warranty with no parts: nothing to pay, no payment section', (tester) async {
      await open(tester, job(warranty: 'in_warranty'));
      expect(find.text('In warranty: nothing to pay.'), findsOneWidget);
      expect(find.text('PAYMENT'), findsNothing);
      expect(find.text('Service charge (₹)'), findsNothing);
    });

    testWidgets('out of warranty with no parts: the charge drives the payment section', (tester) async {
      await open(tester, job(warranty: 'out_of_warranty'));
      expect(find.text('Service charge (₹)'), findsOneWidget);
      expect(find.text('PAYMENT'), findsNothing, reason: 'nothing is due yet');
      await tester.enterText(find.byWidget(field(tester, 'Service charge (₹)')), '500');
      await tester.pump();
      expect(find.text('PAYMENT'), findsOneWidget);
      expect(find.text('Amount due  ₹500'), findsOneWidget);
      expect(field(tester, 'Amount collected (₹)').controller!.text, '500', reason: 'follows the charge until the engineer types their own');
      await tester.enterText(find.byWidget(field(tester, 'Service charge (₹)')), '750.5');
      await tester.pump();
      expect(field(tester, 'Amount collected (₹)').controller!.text, '750.50');
      await tester.enterText(find.byWidget(field(tester, 'Service charge (₹)')), '0');
      await tester.pump();
      expect(find.text('PAYMENT'), findsNothing, reason: 'no charge, no payment');
    });

    testWidgets('payment: online asks for a screenshot; collecting less asks for a reason', (tester) async {
      await open(tester, job(warranty: 'out_of_warranty', parts: [received(['Compressor'], 1500, 300, 1800)]));
      expect(find.textContaining('Payment screenshot', findRichText: true), findsNothing);
      await tester.tap(find.text('Online'));
      await tester.pump();
      expect(find.textContaining('Payment screenshot', findRichText: true), findsOneWidget);
      await tester.tap(find.text('Cash'));
      await tester.pump();
      expect(find.textContaining('Payment screenshot', findRichText: true), findsNothing);

      expect(find.textContaining("Why wasn't the full amount collected?"), findsNothing);
      await tester.enterText(find.widgetWithText(TextField, '1800').first, '1000');
      await tester.pump();
      expect(find.text('₹800 still to be paid'), findsOneWidget);
      expect(find.textContaining("Why wasn't the full amount collected?"), findsOneWidget);
    });

    testWidgets('the button says what is still missing, step by step, and stays disabled', (tester) async {
      await open(tester, job(warranty: 'in_warranty'), role: 'engineer');
      expect(find.text('Record what was damaged'), findsOneWidget);
      expect(mainButton(tester).onTap, isNull);
      await tester.enterText(find.byType(TextField).at(0), 'Compressor');
      await tester.pump();
      expect(find.text('Describe what was done'), findsOneWidget);
      await tester.enterText(find.byType(TextField).at(2), 'Replaced the fuse');
      await tester.pump();
      expect(find.text('Send the OTP to the customer'), findsOneWidget);
      expect(mainButton(tester).onTap, isNull, reason: 'the OTP comes last');
    });

    testWidgets('a parts job asks for the payment before the OTP', (tester) async {
      await open(tester, job(warranty: 'out_of_warranty', parts: [received(['Compressor'], 1500, 300, 1800)]));
      await tester.enterText(find.byType(TextField).at(0), 'Compressor');
      await tester.enterText(find.byType(TextField).at(2), 'Replaced it');
      await tester.pump();
      expect(find.text('Send the OTP to the customer'), findsOneWidget, reason: 'cash in full is already filled in');
      await tester.enterText(find.widgetWithText(TextField, '1800').first, '');
      await tester.pump();
      expect(find.text('Enter the amount collected'), findsOneWidget);
    });
  });

  group('payment card', () {
    Future<void> show(WidgetTester tester, Map<String, dynamic> j) async {
      SharedPreferences.setMockInitialValues({});
      await tester.pumpWidget(MaterialApp(theme: AppTheme.dark, home: Scaffold(body: SingleChildScrollView(child: Padding(padding: const EdgeInsets.all(16), child: OnsiteBillingCard(job: j))))));
      await tester.pump();
    }

    testWidgets('nothing shows for a job that has not been closed', (tester) async {
      await show(tester, job());
      expect(find.text('PAYMENT'), findsNothing);
    });

    testWidgets('a partial online payment shows what was collected, the reference and what is still due', (tester) async {
      await show(tester, {
        ...job(),
        'billing': {'amountDue': 500, 'partsCost': 0, 'serviceCharge': 500},
        'payment': {'mode': 'online', 'amountDue': 500, 'amountCollected': 300, 'balance': 200, 'reference': 'UPI-77', 'notes': 'Rest next week', 'screenshotUrl': 'https://storage.example/smart-care/onsite/s.jpg'},
        'closureDetails': {'damagedItems': [{'name': 'Compressor', 'note': 'seized'}]},
        'fsrUrl': 'https://storage.example/smart-care/fsr/OS-1.pdf',
      });
      expect(find.text('PAYMENT'), findsOneWidget);
      expect(find.text('₹500'), findsWidgets);
      expect(find.text('₹300'), findsOneWidget);
      expect(find.text('Online'), findsOneWidget);
      expect(find.text('UPI-77'), findsOneWidget);
      expect(find.text('₹200'), findsOneWidget);
      expect(find.text('Compressor · seized'), findsOneWidget);
      expect(find.text('View service report'), findsOneWidget);
    });

    testWidgets('a job closed without a payment says so and shows the balance', (tester) async {
      await show(tester, {...job(), 'billing': {'amountDue': 400, 'partsCost': 0, 'serviceCharge': 400}, 'payment': null});
      expect(find.text('No payment was recorded for this job.'), findsOneWidget);
      expect(find.text('Still to pay'), findsOneWidget);
    });

    testWidgets('a warranty job with nothing due shows no balance', (tester) async {
      await show(tester, {...job(), 'billing': {'amountDue': 0, 'partsCost': 900, 'serviceCharge': 100}, 'payment': null});
      expect(find.text('Still to pay'), findsNothing);
      expect(find.text('No payment was recorded for this job.'), findsNothing);
    });
  });
}
