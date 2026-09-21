import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/contact_text.dart';
import 'package:smart_care_flutter/core/offline_queue.dart';
import 'package:smart_care_flutter/core/session.dart';
import 'package:smart_care_flutter/dashboard/firm/firm_data.dart';
import 'package:smart_care_flutter/dashboard/firm/request_wizard_screen.dart';
import 'package:smart_care_flutter/theme/app_theme.dart';
import 'package:smart_care_flutter/widgets/common.dart';

void main() {
  group('what was typed, read as a new contact', () {
    test('a name and a phone number', () {
      expect(newContactFromText('Priya Nair 9876543210'), (name: 'Priya Nair', phone: '9876543210'));
      expect(newContactFromText('ramesh +919876543210'), (name: 'ramesh', phone: '+919876543210'));
      expect(newContactFromText('  ramesh   +91 98765 43210 '), (name: 'ramesh', phone: '+91 98765 43210'));
      expect(newContactFromText('ramesh 98765 43210'), (name: 'ramesh', phone: '98765 43210'));
    });

    test('a number in the name is not swallowed: only a whole phone number is taken', () {
      expect(newContactFromText('Flat 302 Sharma 9876543210'), (name: 'Flat 302 Sharma', phone: '9876543210'));
      expect(newContactFromText('Flat 302 9876543210'), (name: 'Flat 302', phone: '9876543210'));
    });

    test('only a phone number, in any spelling', () {
      expect(newContactFromText('9876543210'), (name: '', phone: '9876543210'));
      expect(newContactFromText('+91 98765 43210'), (name: '', phone: '+91 98765 43210'));
      expect(newContactFromText('98765-43210'), (name: '', phone: '98765-43210'));
    });

    test('only a name', () {
      expect(newContactFromText('Priya'), (name: 'Priya', phone: ''));
      expect(newContactFromText('Om Trading Company'), (name: 'Om Trading Company', phone: ''));
    });

    test('a short number in a name is part of the name, not a phone number', () {
      expect(newContactFromText('Shop 2'), (name: 'Shop 2', phone: ''));
      expect(newContactFromText('Room 12'), (name: 'Room 12', phone: ''));
    });

    test('nothing typed is nothing', () => expect(newContactFromText('   '), (name: '', phone: '')));
  });

  group('finding a saved contact', () {
    final meera = {'name': 'Meera Sharma', 'phone': '+91 98222-22222'};
    test('by part of the name, any case', () {
      expect(contactMatches(meera, 'meer'), isTrue);
      expect(contactMatches(meera, 'SHARMA'), isTrue);
      expect(contactMatches(meera, 'arun'), isFalse);
    });
    test('by part of the phone number, whatever the spelling', () {
      expect(contactMatches(meera, '98222'), isTrue);
      expect(contactMatches(meera, '9822222222'), isTrue);
      expect(contactMatches(meera, '+91 98222'), isTrue);
      expect(contactMatches(meera, '55555'), isFalse);
    });
    test('an empty search matches nothing', () => expect(contactMatches(meera, '  '), isFalse));
  });

  group('the RMA form: no matching contact opens the new-contact form', () {
    final calls = <({String method, String path, Map<String, dynamic> body})>[];
    Map<String, dynamic> createReply = {};
    var existing = <Map<String, dynamic>>[];
    final saved = <Map<String, dynamic>>[];

    setUp(() {
      calls.clear();
      saved.clear();
      existing = [];
      createReply = {'_id': 'newc1', 'name': 'Priya Nair', 'phone': '9876543210', 'type': 'customer', 'email': '', 'address': ''};
    });

    Future<void> withApi(Future<void> Function() body) => http.runWithClient(body, () => MockClient((req) async {
          final json = req.body.isEmpty ? <String, dynamic>{} : Map<String, dynamic>.from(jsonDecode(req.body) as Map);
          calls.add((method: req.method, path: req.url.path, body: json));
          if (req.method == 'POST' && req.url.path == '/api/firm-admin/contacts') {
            saved.add(createReply);
            return http.Response(jsonEncode(createReply), 201, headers: {'content-type': 'application/json'});
          }
          // The follow-up refresh of the contacts: what the firm had, plus what was just saved.
          if (req.method == 'GET' && req.url.path == '/api/firm-admin/contacts') {
            return http.Response(jsonEncode([...existing, ...saved]), 200, headers: {'content-type': 'application/json'});
          }
          return http.Response(jsonEncode(<dynamic>[]), 200, headers: {'content-type': 'application/json'});
        }));

    Future<({FirmData d, AppSession session})> open(WidgetTester tester, {bool employee = false, List<Map<String, dynamic>> contacts = const []}) async {
      SharedPreferences.setMockInitialValues({});
      tester.view.physicalSize = const Size(1000, 4000);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      final session = AppSession()
        ..api.token = 't'
        ..user = UserSession(id: 'u1', name: 'Admin', role: employee ? 'employee' : 'firmAdmin');
      await session.queue.load('u1');
      existing = [...contacts];
      final d = FirmData(session, employeeMode: employee)
        ..loading = false
        ..contacts = [...contacts];
      await tester.pumpWidget(
        MultiProvider(
          providers: [
            ChangeNotifierProvider<AppSession>.value(value: session),
            ChangeNotifierProvider<OfflineQueue>.value(value: session.queue),
            ChangeNotifierProvider<FirmData>.value(value: d),
          ],
          child: MaterialApp(theme: AppTheme.dark, home: const RequestWizardScreen()),
        ),
      );
      await tester.pump();
      return (d: d, session: session);
    }

    Finder search() => find.descendant(of: find.byType(ScSearchBar).first, matching: find.byType(TextField));
    Finder field(String label) => find.descendant(of: find.widgetWithText(ScField, label), matching: find.byType(TextField));
    String textIn(WidgetTester tester, String label) => tester.widget<TextField>(field(label)).controller!.text;

    final meera = {'_id': 'c1', 'name': 'Meera Sharma', 'phone': '9822222222', 'type': 'customer'};

    testWidgets('a name that nobody has opens the form, filled in with that name', (tester) => withApi(() async {
      await open(tester, contacts: [meera]);
      expect(find.text('No matching contact: add a new one'), findsNothing, reason: 'nothing typed yet');
      await tester.enterText(search(), 'Priya Nair');
      await tester.pump();
      expect(find.text('No matching contact: add a new one'), findsOneWidget);
      expect(textIn(tester, 'Name *'), 'Priya Nair');
      expect(textIn(tester, 'Phone *'), '');
    }));

    testWidgets('a name and number typed together fill both boxes, and keep following while typing', (tester) => withApi(() async {
      await open(tester, contacts: [meera]);
      await tester.enterText(search(), 'Priya');
      await tester.pump();
      expect(textIn(tester, 'Name *'), 'Priya');
      await tester.enterText(search(), 'Priya Nair 9876543210');
      await tester.pump();
      expect(textIn(tester, 'Name *'), 'Priya Nair');
      expect(textIn(tester, 'Phone *'), '9876543210');
    }));

    testWidgets('once a box is edited by hand it stops following the search text', (tester) => withApi(() async {
      await open(tester, contacts: [meera]);
      await tester.enterText(search(), 'Priya');
      await tester.pump();
      await tester.enterText(field('Name *'), 'Priya N. (Shop)');
      await tester.pump();
      await tester.enterText(search(), 'Priya Nair');
      await tester.pump();
      expect(textIn(tester, 'Name *'), 'Priya N. (Shop)');
    }));

    testWidgets('a match shows the contact, not the form', (tester) => withApi(() async {
      await open(tester, contacts: [meera]);
      await tester.enterText(search(), 'meer');
      await tester.pump();
      expect(find.text('Meera Sharma'), findsOneWidget);
      expect(find.text('No matching contact: add a new one'), findsNothing);
    }));

    testWidgets('it opens even when the firm has no contacts at all', (tester) => withApi(() async {
      await open(tester);
      await tester.enterText(search(), '9876543210');
      await tester.pump();
      expect(find.text('No matching contact: add a new one'), findsOneWidget);
      expect(textIn(tester, 'Phone *'), '9876543210');
    }));

    testWidgets('saving creates the contact and selects it for the request', (tester) => withApi(() async {
      final opened = await open(tester, contacts: [meera]);
      await tester.enterText(search(), 'Priya Nair 9876543210');
      await tester.pump();
      await tester.enterText(field('Email'), 'priya@example.com');
      await tester.enterText(field('Address'), '5 Lake Road');
      await tester.tap(find.widgetWithText(ScButton, 'Save contact'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));
      await tester.pump();

      final post = calls.singleWhere((c) => c.method == 'POST');
      expect(post.path, '/api/firm-admin/contacts');
      expect(post.body, {'name': 'Priya Nair', 'phone': '9876543210', 'email': 'priya@example.com', 'address': '5 Lake Road', 'type': 'customer'});
      expect(opened.d.contacts.map((c) => c['name']), contains('Priya Nair'), reason: 'in the firm\'s contacts now');
      expect(find.text('No matching contact: add a new one'), findsNothing, reason: 'the form is gone');
      expect(find.text('Priya Nair'), findsOneWidget, reason: 'and the contact is selected');
      expect(find.text('Change'), findsWidgets);
    }));

    testWidgets('a firm admin can save the new contact as a dealer', (tester) => withApi(() async {
      await open(tester);
      await tester.enterText(search(), 'Om Traders 9811111111');
      await tester.pump();
      await tester.tap(find.text('Dealer'));
      await tester.pump();
      await tester.tap(find.widgetWithText(ScButton, 'Save contact'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));
      expect(calls.singleWhere((c) => c.method == 'POST').body['type'], 'dealer');
    }));

    testWidgets('an employee can only add customers: no type to choose, and customer is sent', (tester) => withApi(() async {
      await open(tester, employee: true);
      await tester.enterText(search(), 'Om Traders 9811111111');
      await tester.pump();
      expect(find.text('Dealer'), findsNothing);
      await tester.tap(find.widgetWithText(ScButton, 'Save contact'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));
      expect(calls.singleWhere((c) => c.method == 'POST').body['type'], 'customer');
    }));

    testWidgets('a missing name or a bad number is refused and nothing is saved', (tester) => withApi(() async {
      final opened = await open(tester);
      final toasts = <String>[];
      opened.session.toast.addListener(() => toasts.add(opened.session.toast.value?.message ?? ''));
      await tester.enterText(search(), '9876543210'); // a number but no name
      await tester.pump();
      await tester.tap(find.widgetWithText(ScButton, 'Save contact'));
      await tester.pump();
      expect(toasts.last, contains('name'));

      await tester.enterText(field('Name *'), 'Priya');
      await tester.enterText(field('Phone *'), '12345');
      await tester.tap(find.widgetWithText(ScButton, 'Save contact'));
      await tester.pump();
      expect(toasts.last, contains('10-digit'));
      expect(calls.where((c) => c.method == 'POST'), isEmpty);
    }));

    testWidgets('a number that is already saved selects that contact instead of saving it twice', (tester) => withApi(() async {
      final opened = await open(tester, contacts: [meera]);
      final toasts = <String>[];
      opened.session.toast.addListener(() => toasts.add(opened.session.toast.value?.message ?? ''));
      await tester.enterText(search(), 'Someone Else');
      await tester.pump();
      await tester.enterText(field('Phone *'), '+91 98222-22222'); // Meera's number, spelled differently
      await tester.tap(find.widgetWithText(ScButton, 'Save contact'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));
      expect(calls.where((c) => c.method == 'POST'), isEmpty);
      expect(toasts.last, contains('already saved as Meera Sharma'));
      expect(find.text('Meera Sharma'), findsOneWidget);
      expect(opened.d.contacts, hasLength(1));
    }));

    testWidgets('if the server refuses, the user is told and the form stays', (tester) => http.runWithClient(() async {
      final opened = await open(tester);
      final toasts = <String>[];
      opened.session.toast.addListener(() => toasts.add(opened.session.toast.value?.message ?? ''));
      await tester.enterText(search(), 'Priya Nair 9876543210');
      await tester.pump();
      await tester.tap(find.widgetWithText(ScButton, 'Save contact'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));
      expect(toasts.last, contains('Name, phone, and type are required'));
      expect(find.text('No matching contact: add a new one'), findsOneWidget);
      expect(opened.d.contacts, isEmpty);
    }, () => MockClient((req) async => http.Response(jsonEncode({'error': 'Name, phone, and type are required.'}), 400, headers: {'content-type': 'application/json'}))));
  });
}
