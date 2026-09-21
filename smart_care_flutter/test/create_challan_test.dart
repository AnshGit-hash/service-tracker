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
import 'package:smart_care_flutter/dashboard/firm/create_challan_screen.dart';
import 'package:smart_care_flutter/dashboard/firm/firm_data.dart';
import 'package:smart_care_flutter/theme/app_theme.dart';
import 'package:smart_care_flutter/widgets/common.dart';

Map<String, dynamic> unit(String serial, {String rma = '2026-AAA111', String customer = 'Meera', String product = '4MP Camera', String rid = 'r1', String status = 'in_for_service'}) => {
      'serviceRequestId': rid,
      'rmaCode': rma,
      'customerName': customer,
      'productName': product,
      'modelNo': 'ZL-4MP',
      'serialNumber': serial,
      'problemDescription': 'No video',
      'status': status,
    };

void main() {
  final zoel = {'_id': 'sc1', 'name': 'Zoel Service Hub', 'phone': '9811111111', 'address': 'Pune'};
  final bravo = {'_id': 'sc2', 'name': 'Bravo Repairs', 'phone': '+91 98222-22222', 'address': ''};

  /// The firm's whole stock: 9 units, so the first view is only a preview of it.
  final stock = [
    for (var i = 1; i <= 9; i++) unit('SN-000$i', rma: i <= 3 ? '2026-AAA111' : '2026-BBB${i}22', rid: 'r${i <= 3 ? 1 : i}', customer: i <= 3 ? 'Meera' : 'Arun'),
  ];

  final calls = <({String method, String path, String? query, Map<String, dynamic> body})>[];
  var centres = <Map<String, dynamic>>[];
  var createdCentre = <String, dynamic>{'_id': 'sc9', 'name': 'Acme Repairs', 'phone': '9876543210', 'address': ''};
  var createStatus = 201;
  Duration Function(String query) delayFor = (_) => Duration.zero;
  Map<String, List<Map<String, dynamic>>> Function()? resultsByQuery;

  Future<void> withApi(Future<void> Function() body) {
    calls.clear();
    createStatus = 201;
    delayFor = (_) => Duration.zero;
    resultsByQuery = null;
    return http.runWithClient(body, () => MockClient((req) async {
          final json = {'content-type': 'application/json'};
          final parsed = req.body.isEmpty ? <String, dynamic>{} : Map<String, dynamic>.from(jsonDecode(req.body) as Map);
          calls.add((method: req.method, path: req.url.path, query: req.url.queryParameters['search'], body: parsed));
          if (req.url.path == '/api/firm-admin/service-contacts') {
            if (req.method == 'POST') return http.Response(jsonEncode(createdCentre), 201, headers: json);
            return http.Response(jsonEncode(centres), 200, headers: json);
          }
          if (req.url.path == '/api/firm-admin/transport-challans/stock') {
            final q = req.url.queryParameters['search'] ?? '';
            await Future<void>.delayed(delayFor(q));
            final table = resultsByQuery?.call();
            final found = table != null ? (table[q] ?? <Map<String, dynamic>>[]) : (q.isEmpty ? stock : stock.where((u) => '${u['serialNumber']} ${u['rmaCode']}'.toLowerCase().contains(q.toLowerCase())).toList());
            return http.Response(jsonEncode(found), 200, headers: json);
          }
          if (req.url.path == '/api/firm-admin/transport-challans' && req.method == 'POST') {
            return http.Response(jsonEncode(createStatus == 201 ? {'_id': 'ch1'} : {'error': 'These serial numbers are already present in another transport challan.'}), createStatus, headers: json);
          }
          return http.Response(jsonEncode(<dynamic>[]), 200, headers: json);
        }));
  }

  Future<({AppSession session, List<bool?> popped})> open(WidgetTester tester, {Future<String?> Function(BuildContext)? scan}) async {
    SharedPreferences.setMockInitialValues({});
    tester.view.physicalSize = const Size(1000, 6000);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final session = AppSession()
      ..api.token = 't'
      ..user = UserSession(id: 'u1', name: 'Admin', role: 'firmAdmin');
    await session.queue.load('u1');
    final d = FirmData(session, employeeMode: false)..loading = false;
    final popped = <bool?>[];
    await tester.pumpWidget(
      MultiProvider(
        providers: [
          ChangeNotifierProvider<AppSession>.value(value: session),
          ChangeNotifierProvider<OfflineQueue>.value(value: session.queue),
          ChangeNotifierProvider<FirmData>.value(value: d),
        ],
        child: MaterialApp(
          theme: AppTheme.dark,
          home: Builder(builder: (context) => Scaffold(body: TextButton(onPressed: () async => popped.add(await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => ChangeNotifierProvider.value(value: d, child: CreateChallanScreen(scan: scan ?? (_) async => null, searchDelay: const Duration(milliseconds: 100)))))), child: const Text('open')))),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    return (session: session, popped: popped);
  }

  Finder centreSearch() => find.descendant(of: find.byType(ScSearchBar).first, matching: find.byType(TextField));
  Finder unitSearch() => find.descendant(of: find.byType(ScSearchBar).last, matching: find.byType(TextField));
  Finder field(String label) => find.descendant(of: find.widgetWithText(ScField, label), matching: find.byType(TextField));
  Finder scanButton() => find.descendant(of: find.byType(ScSearchBar).last, matching: find.byType(ScIconButton));
  Future<void> typeUnits(WidgetTester tester, String text) async {
    await tester.enterText(unitSearch(), text);
    await tester.pump(const Duration(milliseconds: 150)); // past the pause before searching
    await tester.pumpAndSettle();
  }

  setUp(() {
    centres = [bravo, zoel];
    createdCentre = {'_id': 'sc9', 'name': 'Acme Repairs', 'phone': '9876543210', 'address': ''};
  });

  group('the service centre', () {
    testWidgets('a few centres are offered at once, and typing narrows them down', (tester) => withApi(() async {
          await open(tester);
          expect(find.text('Zoel Service Hub'), findsOneWidget);
          expect(find.text('Bravo Repairs'), findsOneWidget);
          await tester.enterText(centreSearch(), 'zoe');
          await tester.pump();
          expect(find.text('Zoel Service Hub'), findsOneWidget);
          expect(find.text('Bravo Repairs'), findsNothing);
          await tester.enterText(centreSearch(), '98222'); // by phone, any spelling
          await tester.pump();
          expect(find.text('Bravo Repairs'), findsOneWidget);
        }));

    testWidgets('choosing one shows it as a card, and Change goes back to searching', (tester) => withApi(() async {
          await open(tester);
          await tester.tap(find.text('Zoel Service Hub'));
          await tester.pump();
          expect(find.text('Change'), findsOneWidget);
          expect(find.text('9811111111 · Pune'), findsOneWidget);
          expect(find.text('Bravo Repairs'), findsNothing);
          await tester.tap(find.text('Change'));
          await tester.pump();
          expect(find.text('Bravo Repairs'), findsOneWidget);
        }));

    testWidgets('a name nobody has opens the form right there, filled in from what was typed', (tester) => withApi(() async {
          await open(tester);
          await tester.enterText(centreSearch(), 'Acme Repairs 9876543210');
          await tester.pump();
          expect(find.text('No matching service centre: add a new one'), findsOneWidget);
          expect(tester.widget<TextField>(field('Name *')).controller!.text, 'Acme Repairs');
          expect(tester.widget<TextField>(field('Phone *')).controller!.text, '9876543210');
        }));

    testWidgets('saving creates the centre, selects it, and asks for nothing more', (tester) => withApi(() async {
          final r = await open(tester);
          await tester.enterText(centreSearch(), 'Acme Repairs 9876543210');
          await tester.pump();
          await tester.enterText(field('Address'), 'Nagpur');
          await tester.tap(find.text('Save service centre'));
          await tester.pumpAndSettle();
          final post = calls.singleWhere((c) => c.method == 'POST' && c.path == '/api/firm-admin/service-contacts');
          expect(post.body, {'name': 'Acme Repairs', 'phone': '9876543210', 'address': 'Nagpur', 'email': ''});
          expect(find.text('Change'), findsOneWidget, reason: 'the new centre is selected');
          expect(find.text('Acme Repairs'), findsOneWidget);
          expect(r.session.toast.value?.message, 'Service centre saved.');
        }));

    testWidgets('the name and phone are needed', (tester) => withApi(() async {
          final r = await open(tester);
          await tester.enterText(centreSearch(), 'Acme Repairs');
          await tester.pump();
          await tester.tap(find.text('Save service centre'));
          await tester.pump();
          expect(r.session.toast.value?.message, 'Enter the service centre\'s phone number.');
          expect(r.session.toast.value?.error, isTrue);
          expect(calls.where((c) => c.method == 'POST'), isEmpty);
        }));

    testWidgets('a number that is already saved selects that centre instead of adding it twice', (tester) => withApi(() async {
          final r = await open(tester);
          await tester.enterText(centreSearch(), 'Bravo North +91 98222 22222');
          await tester.pump();
          await tester.tap(find.text('Save service centre'));
          await tester.pumpAndSettle();
          expect(calls.where((c) => c.method == 'POST'), isEmpty);
          expect(find.text('Change'), findsOneWidget);
          expect(find.text('Bravo Repairs'), findsOneWidget);
          expect(r.session.toast.value?.message, 'That number is already saved as Bravo Repairs. Selected.');
        }));

    testWidgets('a new one can be added even when the typed name partly matches an existing one', (tester) => withApi(() async {
          await open(tester);
          await tester.enterText(centreSearch(), 'Zoel North');
          await tester.pump();
          expect(find.text('No matching service centre: add a new one'), findsOneWidget, reason: 'nothing contains "Zoel North"');
          await tester.enterText(centreSearch(), 'Zoel');
          await tester.pump();
          expect(find.text('Zoel Service Hub'), findsOneWidget);
          await tester.tap(find.text('Add "Zoel" as a new service centre'));
          await tester.pump();
          expect(find.text('Add a new service centre'), findsOneWidget);
          expect(tester.widget<TextField>(field('Name *')).controller!.text, 'Zoel');
        }));
  });

  group('finding the units', () {
    testWidgets('a few units show first, with the rest one tap away', (tester) => withApi(() async {
          await open(tester);
          expect(find.byType(SelectableUnitRow), findsNWidgets(6));
          expect(find.text('9 units in service stock'), findsOneWidget);
          await tester.tap(find.text('Show all 9 units'));
          await tester.pump();
          expect(find.byType(SelectableUnitRow), findsNWidgets(9));
        }));

    testWidgets('typing a serial number searches the stock, after a pause', (tester) => withApi(() async {
          await open(tester);
          calls.clear();
          await tester.enterText(unitSearch(), 'SN-0007');
          await tester.pump(const Duration(milliseconds: 50));
          expect(calls, isEmpty, reason: 'still typing: nothing asked yet');
          await tester.pump(const Duration(milliseconds: 100));
          await tester.pumpAndSettle();
          expect(calls.single.query, 'SN-0007');
          expect(find.byType(SelectableUnitRow), findsOneWidget);
          expect(find.text('1 match'), findsOneWidget);
        }));

    testWidgets('an RMA code finds its units, and Tick all shown ticks them', (tester) => withApi(() async {
          await open(tester);
          await typeUnits(tester, '2026-AAA111');
          expect(find.byType(SelectableUnitRow), findsNWidgets(3));
          await tester.tap(find.text('Tick all shown'));
          await tester.pump();
          expect(find.text('3 selected'), findsOneWidget);
          expect(find.text('Untick shown'), findsOneWidget);
        }));

    testWidgets('what is ticked stays ticked while the search changes', (tester) => withApi(() async {
          await open(tester);
          await typeUnits(tester, 'SN-0002');
          await tester.tap(find.byType(SelectableUnitRow));
          await tester.pump();
          await typeUnits(tester, 'SN-0008');
          await tester.tap(find.byType(SelectableUnitRow));
          await tester.pump();
          await typeUnits(tester, 'nothing like it');
          expect(find.text('No unit matches "nothing like it".'), findsOneWidget);
          expect(find.text('2 selected'), findsOneWidget);
          expect(find.byKey(const ValueKey('chip-r1-SN-0002')), findsOneWidget);
          expect(find.byKey(const ValueKey('chip-r8-SN-0008')), findsOneWidget);
        }));

    testWidgets('a chip takes a unit off, and Clear takes them all off', (tester) => withApi(() async {
          await open(tester);
          await typeUnits(tester, '2026-AAA111');
          await tester.tap(find.text('Tick all shown'));
          await tester.pump();
          await tester.tap(find.descendant(of: find.byKey(const ValueKey('chip-r1-SN-0001')), matching: find.byType(Icon)));
          await tester.pump();
          expect(find.text('2 selected'), findsOneWidget);
          await tester.tap(find.text('Clear'));
          await tester.pump();
          expect(find.textContaining('selected'), findsNothing);
        }));

    testWidgets('a slow answer to an older search does not overwrite the newer one', (tester) => withApi(() async {
          resultsByQuery = () => {
                '': [unit('SN-ALL')],
                'ab': [unit('SN-OLD', rid: 'r7')],
                'abc': [unit('SN-NEW', rid: 'r8')],
              };
          delayFor = (q) => q == 'ab' ? const Duration(seconds: 2) : Duration.zero;
          await open(tester);
          await tester.enterText(unitSearch(), 'ab');
          await tester.pump(const Duration(milliseconds: 150)); // "ab" is asked, and is slow
          await tester.enterText(unitSearch(), 'abc');
          await tester.pump(const Duration(milliseconds: 150)); // "abc" is asked, and answers at once
          await tester.pump(const Duration(seconds: 3));
          await tester.pumpAndSettle();
          expect(find.text('SN-NEW'), findsOneWidget);
          expect(find.text('SN-OLD'), findsNothing);
        }));

    testWidgets('scanning a serial that names exactly one unit adds it', (tester) => withApi(() async {
          final r = await open(tester, scan: (_) async => 'SN-0005');
          await tester.tap(scanButton());
          await tester.pumpAndSettle();
          expect(find.text('1 selected'), findsOneWidget);
          expect(find.byKey(const ValueKey('chip-r5-SN-0005')), findsOneWidget);
          expect(r.session.toast.value?.message, 'Added SN-0005.');
        }));

    testWidgets('scanning something that names several units only searches', (tester) => withApi(() async {
          await open(tester, scan: (_) async => '2026-AAA111');
          await tester.tap(scanButton());
          await tester.pumpAndSettle();
          expect(find.byType(SelectableUnitRow), findsNWidgets(3));
          expect(find.textContaining('selected'), findsNothing, reason: 'several units: the user picks');
        }));
  });

  group('creating the challan', () {
    testWidgets('needs a centre and a unit, and says which is missing', (tester) => withApi(() async {
          await open(tester);
          ScButton button() => tester.widget<ScButton>(find.byType(ScButton).last);
          expect(find.text('Choose a service centre'), findsOneWidget);
          expect(button().onTap, isNull);
          await tester.tap(find.text('Zoel Service Hub'));
          await tester.pump();
          expect(find.text('Add the units to send'), findsOneWidget);
          expect(button().onTap, isNull);
          await tester.tap(find.text('SN-0001'));
          await tester.pump();
          expect(find.text('Create challan for 1 unit'), findsOneWidget);
          expect(button().onTap, isNotNull);
        }));

    testWidgets('sends the centre and every ticked unit, and closes with true', (tester) => withApi(() async {
          final r = await open(tester);
          await tester.tap(find.text('Zoel Service Hub'));
          await tester.pump();
          await typeUnits(tester, 'SN-0002');
          await tester.tap(find.byType(SelectableUnitRow));
          await typeUnits(tester, 'SN-0008');
          await tester.tap(find.byType(SelectableUnitRow));
          await tester.pump();
          await tester.enterText(find.descendant(of: find.widgetWithText(ScField, 'Notes (optional)'), matching: find.byType(TextField)), 'Handle with care');
          await tester.tap(find.text('Create challan for 2 units'));
          await tester.pumpAndSettle();

          final post = calls.lastWhere((c) => c.method == 'POST' && c.path == '/api/firm-admin/transport-challans');
          expect(post.body['serviceCenterId'], 'sc1');
          expect(post.body['serviceCenterName'], 'Zoel Service Hub');
          expect(post.body['notes'], 'Handle with care');
          final items = (post.body['items'] as List).cast<Map>();
          expect(items.map((i) => i['serialNumber']), ['SN-0002', 'SN-0008']);
          expect(items.first.keys.toSet(), {'serviceRequestId', 'rmaCode', 'customerName', 'serialNumber', 'productName', 'modelNo', 'problemDescription', 'status'});
          expect(items.first['status'], 'in_for_service');
          expect(find.text('open'), findsOneWidget, reason: 'back on the screen that opened it');
          expect(r.popped, [true]);
        }));

    testWidgets('a refusal from the server keeps the screen, with the choices intact', (tester) => withApi(() async {
          createStatus = 409;
          final r = await open(tester);
          await tester.tap(find.text('Zoel Service Hub'));
          await tester.pump();
          await tester.tap(find.text('SN-0001'));
          await tester.pump();
          await tester.tap(find.text('Create challan for 1 unit'));
          await tester.pumpAndSettle();
          expect(r.session.toast.value?.message, contains('already present in another transport challan'));
          expect(r.session.toast.value?.error, isTrue);
          expect(find.text('Create challan for 1 unit'), findsOneWidget, reason: 'can be corrected and tried again');
          expect(r.popped, isEmpty);
        }));
  });
}
