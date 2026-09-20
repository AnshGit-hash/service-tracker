import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/session.dart';
import 'package:smart_care_flutter/dashboard/shared/onsite_check_in_screen.dart';
import 'package:smart_care_flutter/dashboard/shared/onsite_part_request_screen.dart';
import 'package:smart_care_flutter/dashboard/shared/onsite_warranty_screen.dart';
import 'package:smart_care_flutter/theme/app_theme.dart';
import 'package:smart_care_flutter/theme/ph_icons.dart';
import 'package:smart_care_flutter/widgets/common.dart';

Future<void> open(WidgetTester tester, Widget screen) async {
  SharedPreferences.setMockInitialValues({});
  tester.view.physicalSize = const Size(1000, 4000);
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(ChangeNotifierProvider(create: (_) => AppSession(), child: MaterialApp(theme: AppTheme.dark, home: screen)));
  await tester.pump();
}

String daysAgo(int n) => DateTime.now().toUtc().subtract(Duration(days: n)).toIso8601String();

Map<String, dynamic> job({int? billedDaysAgo, int? suggested, Map<String, dynamic>? warranty}) => {
  '_id': 'job1',
  'ticketId': 'OS-2026-0007',
  'customerDetails': {'name': 'Rahul'},
  if (billedDaysAgo != null) 'billingDetails': {'billingDate': daysAgo(billedDaysAgo)},
  'suggestedWarrantyMonths': suggested,
  'warranty': warranty,
};

/// The screen's main button (the last ScButton).
ScButton mainButton(WidgetTester tester) => tester.widget<ScButton>(find.byType(ScButton).last);

void main() {
  group('warranty check screen', () {
    testWidgets('starts from what the ticket knows: bill date and the catalogue warranty', (tester) async {
      await open(tester, OnsiteWarrantyScreen(job: job(billedDaysAgo: 30, suggested: 12)));
      expect(tester.widget<TextField>(find.byType(TextField).first).controller!.text, '12');
      expect(find.textContaining('In warranty until'), findsOneWidget);
    });

    testWidgets('nothing to go on yet: says what is missing, cannot be saved', (tester) async {
      await open(tester, OnsiteWarrantyScreen(job: job()));
      expect(find.text('Enter the sale date and the warranty period, or mark that there is no invoice.'), findsOneWidget);
      expect(mainButton(tester).onTap, isNull);
    });

    testWidgets('an old sale is out of warranty because the period is over', (tester) async {
      await open(tester, OnsiteWarrantyScreen(job: job(billedDaysAgo: 800, suggested: 12)));
      expect(find.textContaining('Out of warranty: Warranty period over'), findsOneWidget);
    });

    testWidgets('an invoice photo is needed to save (it can\'t be picked in a test, so it stays disabled)', (tester) async {
      await open(tester, OnsiteWarrantyScreen(job: job(billedDaysAgo: 30, suggested: 12)));
      expect(find.textContaining('Invoice photo', findRichText: true), findsOneWidget);
      expect(mainButton(tester).onTap, isNull);
    });

    testWidgets('no invoice: out of warranty, no invoice photo asked for, can be saved', (tester) async {
      await open(tester, OnsiteWarrantyScreen(job: job()));
      await tester.tap(find.text('The customer has no invoice'));
      await tester.pump();
      expect(find.textContaining('Invoice photo', findRichText: true), findsNothing);
      expect(find.textContaining('Out of warranty: No invoice to prove the sale'), findsOneWidget);
      expect(mainButton(tester).onTap, isNotNull);
    });

    testWidgets('ticking a cause of failure asks for a photo of the damage and blocks saving until it is added', (tester) async {
      await open(tester, OnsiteWarrantyScreen(job: job()));
      await tester.tap(find.text('The customer has no invoice'));
      await tester.pump();
      expect(find.textContaining('Photos of the damage', findRichText: true), findsNothing);
      await tester.tap(find.text('Water damage'));
      await tester.pump();
      expect(find.textContaining('Photos of the damage', findRichText: true), findsOneWidget);
      expect(find.textContaining('Water damage'), findsWidgets);
      expect(mainButton(tester).onTap, isNull, reason: 'the evidence photo is required');
      await tester.tap(find.text('Water damage'));
      await tester.pump();
      expect(find.textContaining('Photos of the damage', findRichText: true), findsNothing);
      expect(mainButton(tester).onTap, isNotNull);
    });

    testWidgets('all three causes are offered', (tester) async {
      await open(tester, OnsiteWarrantyScreen(job: job()));
      for (final t in ['Water damage', 'Physical damage', 'High voltage']) {
        expect(find.text(t), findsOneWidget);
      }
    });

    testWidgets('re-checking starts from the earlier answers', (tester) async {
      final w = {
        'decision': 'out_of_warranty',
        'reasons': ['high_voltage'],
        'saleDate': daysAgo(100),
        'warrantyMonths': 24,
        'exclusions': ['high_voltage'],
        'noInvoice': false,
        'invoiceUrl': 'https://storage.example/smart-care/onsite/inv.jpg',
        'evidencePhotos': ['https://storage.example/smart-care/onsite/e.jpg'],
        'notes': 'Burnt board',
        'override': null,
      };
      await open(tester, OnsiteWarrantyScreen(job: job(warranty: w)));
      expect(tester.widget<TextField>(find.byType(TextField).first).controller!.text, '24');
      expect(find.textContaining('Photos of the damage', findRichText: true), findsOneWidget);
      expect(find.textContaining('Out of warranty: High voltage'), findsOneWidget);
      expect(mainButton(tester).onTap, isNotNull, reason: 'the earlier photos count');
    });
  });

  group('part request screen', () {
    Map<String, dynamic> withWarranty(String decision) => <String, dynamic>{
      '_id': 'job1',
      'ticketId': 'OS-2026-0007',
      'customerDetails': <String, dynamic>{'name': 'Rahul'},
      'warranty': <String, dynamic>{'decision': decision, 'override': null},
    };

    testWidgets('cannot be sent until a part is named', (tester) async {
      await open(tester, OnsitePartRequestScreen(job: withWarranty('in_warranty')));
      expect(mainButton(tester).onTap, isNull);
      await tester.enterText(find.byType(TextField).first, 'C');
      await tester.pump();
      expect(mainButton(tester).onTap, isNull, reason: 'one letter is not a part name');
      await tester.enterText(find.byType(TextField).first, 'Compressor');
      await tester.pump();
      expect(mainButton(tester).onTap, isNotNull);
    });

    testWidgets('parts can be added and removed, and the quantity stepped', (tester) async {
      await open(tester, OnsitePartRequestScreen(job: withWarranty('in_warranty')));
      expect(find.text('Part 1'), findsOneWidget);
      await tester.tap(find.text('Add another part'));
      await tester.pump();
      expect(find.text('Part 2'), findsOneWidget);

      // Quantity starts at 1 and is stepped with + / −, never below 1.
      expect(find.text('1'), findsNWidgets(2));
      await tester.tap(find.byIcon(PhosphorIconsRegular.plus).first);
      await tester.pump();
      expect(find.text('2'), findsOneWidget);
      await tester.tap(find.byIcon(PhosphorIconsRegular.minus).first);
      await tester.pump();
      expect(find.text('2'), findsNothing);
      await tester.tap(find.byIcon(PhosphorIconsRegular.minus).first);
      await tester.pump();
      expect(find.text('0'), findsNothing, reason: 'quantity never goes below 1');

      // Each row of a multi-part request can be removed; the last one can't.
      await tester.tap(find.byIcon(PhosphorIconsRegular.trash).first);
      await tester.pump();
      expect(find.text('Part 2'), findsNothing);
      expect(find.byIcon(PhosphorIconsRegular.trash), findsNothing);
    });

    testWidgets('a blank second row is ignored; a half-typed one blocks sending', (tester) async {
      await open(tester, OnsitePartRequestScreen(job: withWarranty('in_warranty')));
      await tester.enterText(find.byType(TextField).first, 'Compressor');
      await tester.tap(find.text('Add another part'));
      await tester.pump();
      expect(mainButton(tester).onTap, isNotNull, reason: 'the empty extra row is ignored');
      await tester.enterText(find.byType(TextField).at(1), 'X');
      await tester.pump();
      expect(mainButton(tester).onTap, isNull);
    });

    testWidgets('tells the engineer what it means for the customer: in warranty vs out', (tester) async {
      await open(tester, OnsitePartRequestScreen(job: withWarranty('in_warranty')));
      expect(find.textContaining('in warranty, so the part cost is covered'), findsOneWidget);
      await open(tester, OnsitePartRequestScreen(job: withWarranty('out_of_warranty')));
      expect(find.textContaining('out of warranty, so the customer pays'), findsOneWidget);
    });

    testWidgets('the office\'s override decides which message is shown', (tester) async {
      final j = withWarranty('out_of_warranty');
      (j['warranty'] as Map<String, dynamic>)['override'] = <String, dynamic>{'decision': 'in_warranty', 'reason': 'goodwill'};
      await open(tester, OnsitePartRequestScreen(job: j));
      expect(find.textContaining('in warranty, so the part cost is covered'), findsOneWidget);
    });
  });

  group('start work (check-in) screen', () {
    testWidgets('asks for serial, product and issue photos (required) and an optional extra; cannot start yet', (tester) async {
      await open(tester, OnsiteCheckInScreen(job: job()));
      for (final label in ['Serial number', 'Product', 'Issue / fault', 'Other']) {
        expect(find.textContaining(label, findRichText: true), findsWidgets, reason: label);
      }
      expect(find.text('required', findRichText: true, skipOffstage: false), findsNothing, reason: 'the tag is part of the label text');
      expect(find.textContaining('required', findRichText: true), findsNWidgets(3));
      expect(find.textContaining('optional', findRichText: true), findsWidgets);
      expect(find.text('Still needed: serial number, product, issue / fault'), findsOneWidget);
      expect(mainButton(tester).onTap, isNull);
    });
  });
}
