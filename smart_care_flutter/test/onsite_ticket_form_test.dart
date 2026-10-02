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
import 'package:smart_care_flutter/dashboard/shared/onsite_ticket_form_screen.dart';
import 'package:smart_care_flutter/theme/app_theme.dart';
import 'package:smart_care_flutter/theme/ph_icons.dart';
import 'package:smart_care_flutter/widgets/common.dart';

typedef Call = ({String method, String path, Map<String, dynamic> body});

/// The new-ticket form and the ticket screen's new sections, against a mock server.
void main() {
  final calls = <Call>[];
  late Map<String, dynamic> options;
  late List<Map<String, dynamic>> duplicates;
  late Map<String, dynamic> createReply;
  late Map<String, dynamic> centers;
  final centerQueries = <String>[];
  bool? result;

  setUp(() {
    calls.clear();
    options = {'whatsappEnabled': true, 'whatsappNote': ''};
    duplicates = [];
    createReply = {'success': true, 'ticketId': 'OS-2026-0009', 'assigned': false};
    centers = {'branches': [], 'suggestions': []};
    centerQueries.clear();
    result = null;
  });

  Future<void> withApi(Future<void> Function() body) => http.runWithClient(body, () => MockClient((req) async {
        final json = req.body.isEmpty ? <String, dynamic>{} : Map<String, dynamic>.from(jsonDecode(req.body) as Map);
        calls.add((method: req.method, path: req.url.path, body: json));
        Object reply = {'success': true};
        if (req.method == 'GET' && req.url.path == '/api/on-site/requests/options') reply = options;
        if (req.method == 'GET' && req.url.path == '/api/on-site/requests/duplicates') reply = {'duplicates': duplicates};
        if (req.method == 'POST' && req.url.path == '/api/on-site/requests') reply = createReply;
        if (req.method == 'GET' && req.url.path == '/api/on-site/branches/options') {
          centerQueries.add(req.url.query);
          reply = centers;
        }
        return http.Response(jsonEncode(reply), 200, headers: {'content-type': 'application/json'});
      }));

  final contacts = <Map<String, dynamic>>[
    {'id': 'c1', 'name': 'Meera Sharma', 'phone': '9822222222', 'type': 'customer', 'address': '5 Lake Road'},
    {'id': 'c2', 'name': 'Arun Traders', 'phone': '9833333333', 'type': 'dealer', 'address': 'Market'},
  ];
  final products = <Map<String, dynamic>>[
    {'id': 'p1', 'name': 'Split AC 1.5T', 'modelNo': 'SA-15', 'warranty': 24},
  ];
  final engineers = <Map<String, dynamic>>[
    {'id': 'e1', 'name': 'Ravi Kumar', 'area': 'North', 'status': 'active'},
    {'id': 'e2', 'name': 'Gone Away', 'area': 'South', 'status': 'inactive'},
  ];

  /// Opens the form from a button, the way the app does, so that what it pops can be checked.
  Future<AppSession> openForm(WidgetTester tester, {String role = 'firmAdmin', Map<String, dynamic>? job, bool withLists = true}) async {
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
        providers: [ChangeNotifierProvider<AppSession>.value(value: session), ChangeNotifierProvider<OfflineQueue>.value(value: session.queue)],
        child: MaterialApp(
          theme: AppTheme.dark,
          home: Builder(
            builder: (context) => Scaffold(
              body: TextButton(
                onPressed: () async {
                  result = await Navigator.of(context).push<bool>(MaterialPageRoute(
                    builder: (_) => OnsiteTicketFormScreen(job: job, engineers: withLists ? engineers : const [], contacts: withLists ? contacts : const [], products: withLists ? products : const []),
                  ));
                },
                child: const Text('open'),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    return session;
  }

  /// The text box of the inline search whose hint starts with [hint] (customer / product search).
  Finder searchBox(String hint) => find.descendant(of: find.byWidgetPredicate((w) => w is ScSearchBar && w.hint.startsWith(hint)), matching: find.byType(TextField));
  String textOf(WidgetTester tester, String label) => tester.widget<TextField>(find.descendant(of: find.widgetWithText(ScField, label), matching: find.byType(TextField))).controller!.text;

  Finder field(String label) => find.descendant(of: find.widgetWithText(ScField, label), matching: find.byType(TextField));
  Future<void> type(WidgetTester tester, String label, String text) async {
    await tester.enterText(field(label), text);
    await tester.pump();
  }

  Future<void> fillRequired(WidgetTester tester) async {
    await type(tester, 'Customer name *', 'Rahul');
    await type(tester, 'Phone *', '9876543210');
    await type(tester, 'Address *', '12 Main St');
    await type(tester, 'Product *', 'Split AC');
    await type(tester, 'Reported issue *', 'Not cooling');
  }

  Future<void> settleIo(WidgetTester tester) async {
    await tester.pump(const Duration(milliseconds: 600));
    await tester.pump();
  }

  Call createCall() => calls.singleWhere((c) => c.method == 'POST');

  testWidgets('a new ticket with only the required fields is created with the defaults', (tester) => withApi(() async {
    await openForm(tester);
    await fillRequired(tester);
    await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
    await tester.pump();
    await settleIo(tester);
    await tester.pumpAndSettle();

    final b = createCall().body;
    expect(createCall().path, '/api/on-site/requests');
    expect((b['customerDetails'] as Map)['name'], 'Rahul');
    expect(b['serviceType'], 'repair');
    expect(b['priority'], 'normal');
    expect(b.containsKey('assignment'), isFalse);
    expect(b['notifyCustomer'], true);
    expect(result, isTrue, reason: 'the screen closes and says it saved');
  }));

  testWidgets('nothing is sent while something required is missing, and the user is told what', (tester) => withApi(() async {
    final session = await openForm(tester);
    await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
    await tester.pump();
    expect(session.toast.value?.message, contains("customer's name, phone number and address"));
    expect(calls.where((c) => c.method == 'POST'), isEmpty);

    await type(tester, 'Customer name *', 'Rahul');
    await type(tester, 'Phone *', '12345');
    await type(tester, 'Address *', 'x');
    await type(tester, 'Product *', 'AC');
    await type(tester, 'Reported issue *', 'x');
    await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
    await tester.pump();
    expect(session.toast.value?.message, contains('valid 10-digit customer phone'));
    expect(calls.where((c) => c.method == 'POST'), isEmpty);
  }));

  testWidgets('type of visit, issue category, priority and site details go into the request', (tester) => withApi(() async {
    await openForm(tester);
    await fillRequired(tester);
    await tester.tap(find.text('AMC visit'));
    await tester.tap(find.text('Poor performance'));
    await tester.tap(find.text('Urgent'));
    await tester.tap(find.text('Afternoon (12 – 4 pm)'));
    await type(tester, 'Landmark', 'Blue gate');
    await type(tester, 'Map link', 'https://maps.example/x');
    await type(tester, 'On-site contact person', 'Sita');
    await type(tester, 'On-site contact phone', '9811111111');
    await type(tester, 'Biller name', 'Shop');
    await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
    await tester.pump();
    await settleIo(tester);

    final b = createCall().body;
    expect(b['serviceType'], 'amc');
    expect(b['issueCategory'], 'performance');
    expect(b['priority'], 'urgent');
    expect(b['siteDetails'], {'landmark': 'Blue gate', 'mapLink': 'https://maps.example/x', 'contactName': 'Sita', 'contactPhone': '9811111111', 'preferredTimeSlot': 'afternoon'});
    expect((b['billingDetails'] as Map)['billerName'], 'Shop');
    expect((b['billingDetails'] as Map).containsKey('warrantyMonths'), isFalse, reason: 'the months come from the product list');
  }));

  testWidgets('tapping the chosen issue category again clears it', (tester) => withApi(() async {
    await openForm(tester);
    await fillRequired(tester);
    await tester.tap(find.text('Poor performance'));
    await tester.pump();
    await tester.tap(find.text('Poor performance'));
    await tester.pump();
    await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
    await tester.pump();
    await settleIo(tester);
    expect(createCall().body['issueCategory'], '');
  }));

  testWidgets('searching for an existing customer fills the name, phone and address (dealers are not offered)', (tester) => withApi(() async {
    await openForm(tester);
    await tester.enterText(searchBox('Search an existing customer'), 'arun');
    await tester.pump();
    expect(find.text('Arun Traders'), findsNothing, reason: 'a dealer is not a customer');
    expect(find.textContaining('add "arun" as a new customer'), findsOneWidget);

    await tester.enterText(searchBox('Search an existing customer'), 'meer');
    await tester.pump();
    await tester.tap(find.widgetWithText(ScListRow, 'Meera Sharma'));
    await tester.pumpAndSettle();

    expect(textOf(tester, 'Customer name *'), 'Meera Sharma');
    expect(textOf(tester, 'Phone *'), '9822222222');
    expect(textOf(tester, 'Address *'), '5 Lake Road');
    expect(find.text('Change'), findsOneWidget, reason: 'the search collapses into a selected row');

    await tester.tap(find.text('Change'));
    await tester.pumpAndSettle();
    expect(searchBox('Search an existing customer'), findsOneWidget, reason: 'and can be reopened');
  }));

  testWidgets('no matching customer: one tap makes what was typed the new customer\'s name and phone', (tester) => withApi(() async {
    await openForm(tester);
    await tester.enterText(searchBox('Search an existing customer'), 'Priya Nair 9876543210');
    await tester.pump();
    await tester.tap(find.textContaining('as a new customer'));
    await tester.pumpAndSettle();
    expect(textOf(tester, 'Customer name *'), 'Priya Nair');
    expect(textOf(tester, 'Phone *'), '9876543210');
    expect(textOf(tester, 'On-site contact person'), 'Priya Nair', reason: 'the contact follows the customer');
    expect(searchBox('Search an existing customer'), findsOneWidget);
    expect(tester.widget<TextField>(searchBox('Search an existing customer')).controller!.text, isEmpty);
  }));

  testWidgets('a customer can be found by a piece of their phone number, in any spelling', (tester) => withApi(() async {
    await openForm(tester);
    await tester.enterText(searchBox('Search an existing customer'), '98222');
    await tester.pump();
    expect(find.widgetWithText(ScListRow, 'Meera Sharma'), findsOneWidget);
  }));

  testWidgets('searching the product list fills the name and model, and typing over them lets go of the product', (tester) => withApi(() async {
    await openForm(tester);
    await tester.enterText(searchBox('Search your products'), 'sa-15');
    await tester.pump();
    await tester.tap(find.widgetWithText(ScListRow, 'Split AC 1.5T'));
    await tester.pumpAndSettle();
    expect(textOf(tester, 'Product *'), 'Split AC 1.5T');
    expect(textOf(tester, 'Model'), 'SA-15');
    expect(find.widgetWithText(ScField, 'Warranty (months)'), findsNothing, reason: 'the warranty period is not asked for');
    expect(find.text('Change'), findsWidgets);

    await type(tester, 'Model', 'SA-16');
    expect(searchBox('Search your products'), findsOneWidget, reason: 'no longer the product that was picked');
  }));

  testWidgets('a product that is not in the list can just be typed', (tester) => withApi(() async {
    await openForm(tester);
    await tester.enterText(searchBox('Search your products'), 'zzz');
    await tester.pump();
    expect(find.textContaining('No matching product'), findsOneWidget);
    await fillRequired(tester);
    await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
    await tester.pump();
    await settleIo(tester);
    expect((createCall().body['productDetails'] as Map)['name'], 'Split AC');
  }));

  testWidgets('the pickers are left out when there is nothing to pick from', (tester) => withApi(() async {
    await openForm(tester, withLists: false);
    expect(find.byType(ScSearchBar), findsNothing);
    expect(find.text('No engineers to choose from.'), findsOneWidget);
  }));

  group('the warranty hint (the period comes from the product list)', () {
    Map<String, dynamic> ticket({String product = 'Split AC 1.5T', String model = 'SA-15', Object? suggested}) => {
          '_id': 'job1',
          'ticketId': 'OS-1',
          'customerDetails': {'name': 'A', 'phone': '9876543210', 'address': 'a'},
          'productDetails': {'name': product, 'model': model, 'problemDescription': 'x'},
          'billingDetails': {'billingDate': '2020-01-15T00:00:00.000Z'},
          'suggestedWarrantyMonths': ?suggested,
        };

    testWidgets('uses the listed product\'s months with the purchase date', (tester) => withApi(() async {
      await openForm(tester, job: ticket());
      expect(find.text('Warranty ended on 15 Jan 2022 (24 months, from your product list).'), findsOneWidget);
    }));

    testWidgets('a product typed in a different case still finds its months', (tester) => withApi(() async {
      await openForm(tester, job: ticket(product: 'split ac 1.5t', model: 'sa-15'));
      expect(find.textContaining('(24 months, from your product list)'), findsOneWidget);
    }));

    testWidgets('a product that is not listed has no hint, unless the ticket already knows its months', (tester) => withApi(() async {
      await openForm(tester, job: ticket(product: 'Unlisted thing', model: ''));
      expect(find.textContaining('months, from your product list'), findsNothing);
    }));

    testWidgets('falls back to the months the ticket list worked out', (tester) => withApi(() async {
      await openForm(tester, job: ticket(product: 'Unlisted thing', model: '', suggested: 120), withLists: false);
      expect(find.text('Under warranty until 15 Jan 2030 (120 months, from your product list).'), findsOneWidget);
    }));
  });

  group('an open ticket for the same customer or product', () {
    testWidgets('is warned about once a full phone number is typed, and never blocks saving', (tester) => withApi(() async {
      duplicates = [
        {'id': 'x1', 'ticketId': 'OS-2026-0003', 'status': 'work_in_progress', 'customerName': 'Rahul', 'productName': 'Split AC', 'matchedOn': ['phone']},
      ];
      await openForm(tester);
      expect(find.textContaining('Already open'), findsNothing);
      await type(tester, 'Phone *', '9876543210');
      await settleIo(tester);
      expect(find.text('Already open for this customer'), findsOneWidget);
      expect(find.textContaining('OS-2026-0003'), findsOneWidget);
      expect(calls.any((c) => c.path == '/api/on-site/requests/duplicates'), isTrue);

      await fillRequired(tester);
      await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
      await tester.pump();
      await settleIo(tester);
      expect(calls.where((c) => c.method == 'POST'), hasLength(1));
    }));

    testWidgets('a half-typed phone number asks nothing', (tester) => withApi(() async {
      await openForm(tester);
      await type(tester, 'Phone *', '98765');
      await settleIo(tester);
      expect(calls.any((c) => c.path == '/api/on-site/requests/duplicates'), isFalse);
    }));

    testWidgets('is described as a product when only the serial number matched', (tester) => withApi(() async {
      duplicates = [
        {'id': 'x1', 'ticketId': 'OS-2026-0004', 'status': 'open', 'customerName': 'Someone', 'productName': 'Fridge', 'matchedOn': ['serial']},
      ];
      await openForm(tester);
      await type(tester, 'Serial number', 'SN-123');
      await settleIo(tester);
      expect(find.text('Already open for this product'), findsOneWidget);
    }));
  });

  group('save to contacts', () {
    testWidgets('offered for a number that is not a contact yet, and sent when ticked', (tester) => withApi(() async {
      await openForm(tester);
      await fillRequired(tester);
      expect(find.text('Save this customer to Contacts'), findsOneWidget);
      await tester.tap(find.text('Save this customer to Contacts'));
      await tester.pump();
      await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
      await tester.pump();
      await settleIo(tester);
      expect(createCall().body['saveContact'], true);
    }));

    testWidgets('not offered for an existing contact (in any spelling of the number)', (tester) => withApi(() async {
      await openForm(tester);
      await type(tester, 'Phone *', '+91 98222-22222');
      expect(find.text('Save this customer to Contacts'), findsNothing);
    }));
  });

  group('the on-site contact person', () {
    testWidgets('starts as the customer and follows them while they are typed', (tester) => withApi(() async {
      await openForm(tester);
      await type(tester, 'Customer name *', 'Rahul');
      await type(tester, 'Phone *', '9876543210');
      expect(textOf(tester, 'On-site contact person'), 'Rahul');
      expect(textOf(tester, 'On-site contact phone'), '9876543210');
      expect(find.text('Same as customer'), findsNothing, reason: 'nothing to reset yet');

      await fillRequired(tester);
      await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
      await tester.pump();
      await settleIo(tester);
      expect((createCall().body['siteDetails'] as Map)['contactName'], 'Rahul');
      expect((createCall().body['siteDetails'] as Map)['contactPhone'], '9876543210');
    }));

    testWidgets('picking a customer fills the contact person too', (tester) => withApi(() async {
      await openForm(tester);
      await tester.enterText(searchBox('Search an existing customer'), 'meer');
      await tester.pump();
      await tester.tap(find.widgetWithText(ScListRow, 'Meera Sharma'));
      await tester.pumpAndSettle();
      expect(textOf(tester, 'On-site contact person'), 'Meera Sharma');
      expect(textOf(tester, 'On-site contact phone'), '9822222222');
    }));

    testWidgets('can be someone else, and then no longer follows the customer', (tester) => withApi(() async {
      await openForm(tester);
      await type(tester, 'Customer name *', 'Rahul');
      await type(tester, 'On-site contact person', 'Sita (tenant)');
      await type(tester, 'On-site contact phone', '9811111111');
      await type(tester, 'Customer name *', 'Rahul Kumar');
      await type(tester, 'Phone *', '9876543210');
      expect(textOf(tester, 'On-site contact person'), 'Sita (tenant)');
      expect(textOf(tester, 'On-site contact phone'), '9811111111');

      await fillRequired(tester);
      await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
      await tester.pump();
      await settleIo(tester);
      expect((createCall().body['siteDetails'] as Map)['contactName'], 'Sita (tenant)');
      expect((createCall().body['siteDetails'] as Map)['contactPhone'], '9811111111');
    }));

    testWidgets('"Same as customer" puts the customer back and follows them again', (tester) => withApi(() async {
      await openForm(tester);
      await type(tester, 'Customer name *', 'Rahul');
      await type(tester, 'Phone *', '9876543210');
      await type(tester, 'On-site contact person', 'Sita');
      await tester.tap(find.text('Same as customer'));
      await tester.pump();
      expect(textOf(tester, 'On-site contact person'), 'Rahul');
      expect(textOf(tester, 'On-site contact phone'), '9876543210');
      expect(find.text('Same as customer'), findsNothing);
      await type(tester, 'Customer name *', 'Rahul K');
      expect(textOf(tester, 'On-site contact person'), 'Rahul K');
    }));

    testWidgets('an old ticket, edited, starts with the customer as the contact', (tester) => withApi(() async {
      await openForm(tester, job: {
        '_id': 'old1',
        'ticketId': 'OS-2025-0001',
        'customerDetails': {'name': 'Old', 'phone': '9876543210', 'address': 'a'},
        'productDetails': {'name': 'Fan', 'problemDescription': 'x'},
      });
      expect(textOf(tester, 'On-site contact person'), 'Old');
      expect(textOf(tester, 'On-site contact phone'), '9876543210');
    }));

    testWidgets('a ticket that already has a different contact keeps it when the customer is edited', (tester) => withApi(() async {
      await openForm(tester, job: {
        '_id': 'job9',
        'ticketId': 'OS-2026-0009',
        'customerDetails': {'name': 'Nisha', 'phone': '9855500001', 'address': 'a'},
        'productDetails': {'name': 'Fan', 'problemDescription': 'x'},
        'siteDetails': {'contactName': 'Sita', 'contactPhone': '9811111111'},
      });
      await type(tester, 'Customer name *', 'Nisha V');
      expect(textOf(tester, 'On-site contact person'), 'Sita');
      expect(find.text('Same as customer'), findsOneWidget);
    }));
  });

  group('assign now', () {
    testWidgets('the office can pick an engineer (active ones only) and the request carries it', (tester) => withApi(() async {
      await openForm(tester);
      await fillRequired(tester);
      expect(find.text('Assign now'.toUpperCase()), findsOneWidget);
      await tester.tap(find.text('Assign later'));
      await tester.pumpAndSettle();
      expect(find.text('Gone Away'), findsNothing);
      await tester.tap(find.text('Ravi Kumar'));
      await tester.pumpAndSettle();
      expect(find.text('Visit date'), findsOneWidget, reason: 'the date and note appear once someone is chosen');

      await type(tester, 'Note for the engineer', 'Call first');
      await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
      await tester.pump();
      await settleIo(tester);
      expect(createCall().body['assignment'], {'engineerId': 'e1', 'expectedVisitAt': null, 'notes': 'Call first'});
    }));

    testWidgets('clearing the engineer removes the assignment', (tester) => withApi(() async {
      await openForm(tester);
      await fillRequired(tester);
      await tester.tap(find.text('Assign later'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Ravi Kumar'));
      await tester.pumpAndSettle();
      await tester.tap(find.byIcon(PhosphorIconsRegular.x));
      await tester.pumpAndSettle();
      expect(find.text('Assign later'), findsOneWidget);
      await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
      await tester.pump();
      await settleIo(tester);
      expect(createCall().body.containsKey('assignment'), isFalse);
    }));

    testWidgets('an engineer who may create tickets does not see it', (tester) => withApi(() async {
      await openForm(tester, role: 'engineer');
      expect(find.text('ASSIGN NOW'), findsNothing);
      await fillRequired(tester);
      await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
      await tester.pump();
      await settleIo(tester);
      expect(createCall().body.containsKey('assignment'), isFalse);
    }));
  });

  group('the WhatsApp message', () {
    testWidgets('can be switched off, and the request says so', (tester) => withApi(() async {
      await openForm(tester);
      await tester.pumpAndSettle();
      await fillRequired(tester);
      expect(find.textContaining('will get their ticket number on 9876543210'), findsOneWidget);
      await tester.tap(find.text('Send a WhatsApp confirmation'));
      await tester.pump();
      expect(find.text("The customer won't be messaged."), findsOneWidget);
      await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
      await tester.pump();
      await settleIo(tester);
      expect(createCall().body['notifyCustomer'], false);
    }));

    testWidgets('is unavailable, with the reason, when the firm has WhatsApp off', (tester) => withApi(() async {
      options = {'whatsappEnabled': false, 'whatsappNote': 'WhatsApp messages are disabled for this firm.'};
      await openForm(tester);
      await tester.pumpAndSettle();
      expect(find.textContaining("WhatsApp messages are disabled for this firm. The customer won't be messaged."), findsOneWidget);
      final box = tester.widget<CheckboxListTile>(find.byType(CheckboxListTile).last);
      expect(box.onChanged, isNull, reason: 'cannot be ticked');
      expect(box.value, isFalse);
    }));
  });

  testWidgets('if the server cannot say whether WhatsApp is on, the box still works and shows what will be sent', (tester) => http.runWithClient(() async {
    await openForm(tester);
    await tester.pumpAndSettle();
    final box = tester.widget<CheckboxListTile>(find.byType(CheckboxListTile).last);
    expect(box.onChanged, isNotNull);
    expect(box.value, isTrue);
    expect(find.text('The customer is messaged if WhatsApp is on for this firm.'), findsOneWidget);
    await fillRequired(tester);
    await tester.tap(find.text('Send a WhatsApp confirmation'));
    await tester.pump();
    expect(find.text("The customer won't be messaged."), findsOneWidget);
    await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
    await tester.pump();
    await settleIo(tester);
    expect(createCall().body['notifyCustomer'], false);
  }, () => MockClient((req) async {
        final json = req.body.isEmpty ? <String, dynamic>{} : Map<String, dynamic>.from(jsonDecode(req.body) as Map);
        calls.add((method: req.method, path: req.url.path, body: json));
        // An older server: the new read routes do not exist.
        if (req.method == 'GET') return http.Response(jsonEncode({'error': 'not found'}), 404, headers: {'content-type': 'application/json'});
        return http.Response(jsonEncode(createReply), 200, headers: {'content-type': 'application/json'});
      })));

  testWidgets('what the server says about the new ticket is shown', (tester) => withApi(() async {
    createReply = {'success': true, 'ticketId': 'OS-2026-0042', 'assigned': true, 'notificationSent': true};
    final session = await openForm(tester);
    final toasts = <String>[];
    session.toast.addListener(() => toasts.add(session.toast.value?.message ?? ''));
    await fillRequired(tester);
    await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
    await tester.pump();
    await settleIo(tester);
    expect(toasts.join(' '), allOf(contains('OS-2026-0042'), contains('Engineer assigned.'), contains('Customer notified on WhatsApp.')));
  }));

  testWidgets('if the engineer could not be assigned after all, the user is told', (tester) => withApi(() async {
    createReply = {'success': true, 'ticketId': 'OS-2026-0043', 'assigned': false, 'assignmentError': 'Invalid engineer selected.'};
    final session = await openForm(tester);
    final toasts = <String>[];
    session.toast.addListener(() => toasts.add(session.toast.value?.message ?? ''));
    await fillRequired(tester);
    await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
    await tester.pump();
    await settleIo(tester);
    expect(toasts.join(' '), contains('Engineer not assigned: Invalid engineer selected.'));
    expect(result, isTrue, reason: 'the ticket itself was saved');
  }));

  group('editing', () {
    Map<String, dynamic> job() => {
          '_id': 'job1',
          'ticketId': 'OS-2026-0011',
          'status': 'open',
          'customerDetails': {'name': 'Nisha', 'phone': '9855500001', 'address': '22 Garden Road', 'pincode': '226010'},
          'productDetails': {'name': 'Split AC', 'model': 'SA-15', 'serialNumber': 'SN1', 'problemDescription': 'Loud'},
          'billingDetails': {'billerName': 'Shop', 'billingDate': '2025-03-01T00:00:00.000Z', 'warrantyMonths': 24, 'invoiceUrl': ''},
          'serviceType': 'maintenance',
          'priority': 'urgent',
          'issueCategory': 'performance',
          'siteDetails': {'landmark': 'Blue gate', 'mapLink': '', 'contactName': '', 'contactPhone': '', 'preferredTimeSlot': 'evening'},
        };

    testWidgets('starts from the ticket, has no create-only sections, and saves with PATCH', (tester) => withApi(() async {
      await openForm(tester, job: job());
      expect(tester.widget<TextField>(field('Customer name *')).controller!.text, 'Nisha');
      expect(tester.widget<TextField>(field('Landmark')).controller!.text, 'Blue gate');
      expect(find.widgetWithText(ScField, 'Warranty (months)'), findsNothing);
      expect(find.text('ASSIGN NOW'), findsNothing);
      expect(find.text('MESSAGE TO THE CUSTOMER'), findsNothing);
      expect(find.text('Find an existing customer'), findsNothing);

      await type(tester, 'Landmark', 'Red gate');
      await tester.tap(find.widgetWithText(ScButton, 'Save changes'));
      await tester.pump();
      await settleIo(tester);

      final save = calls.singleWhere((c) => c.method == 'PATCH');
      expect(save.path, '/api/on-site/requests/job1');
      expect(save.body['priority'], 'urgent');
      expect(save.body['serviceType'], 'maintenance');
      expect((save.body['siteDetails'] as Map)['landmark'], 'Red gate');
      expect((save.body['siteDetails'] as Map)['preferredTimeSlot'], 'evening');
      expect((save.body['billingDetails'] as Map)['billingDate'], '2025-03-01');
      expect((save.body['billingDetails'] as Map).containsKey('warrantyMonths'), isFalse);
      expect(save.body.containsKey('assignment'), isFalse);
      expect(calls.any((c) => c.path == '/api/on-site/requests/options'), isFalse, reason: 'nothing to ask about WhatsApp when editing');
      expect(result, isTrue);
    }));

    testWidgets('does not warn about the ticket being edited itself', (tester) => withApi(() async {
      await openForm(tester, job: job());
      await settleIo(tester);
      final dup = calls.firstWhere((c) => c.path == '/api/on-site/requests/duplicates', orElse: () => (method: '', path: '', body: const {}));
      expect(dup.path, '/api/on-site/requests/duplicates');
    }));

    testWidgets('an old ticket can be opened and saved as it is', (tester) => withApi(() async {
      await openForm(tester, job: {
        '_id': 'old1',
        'ticketId': 'OS-2025-0001',
        'status': 'open',
        'customerDetails': {'name': 'Old', 'phone': '9876543210', 'address': 'a'},
        'productDetails': {'name': 'Fan', 'problemDescription': 'Noisy'},
      });
      await tester.tap(find.widgetWithText(ScButton, 'Save changes'));
      await tester.pump();
      await settleIo(tester);
      final save = calls.singleWhere((c) => c.method == 'PATCH');
      expect(save.body['serviceType'], 'repair');
      expect(save.body['priority'], 'normal');
    }));
  });

  group('the ticket screen', () {
    Map<String, dynamic> logged({String status = 'assigned'}) => {
          '_id': 'job1',
          'ticketId': 'OS-2026-0012',
          'status': status,
          'customerDetails': {'name': 'Nisha', 'phone': '9855500001', 'address': '22 Garden Road'},
          'productDetails': {'name': 'Split AC', 'serialNumber': 'SN1', 'problemDescription': 'Loud'},
          'billingDetails': {'billerName': 'Lucknow Electronics', 'billingDate': '2025-03-01T00:00:00.000Z', 'warrantyMonths': 24, 'invoiceUrl': 'https://storage.example/onsite/i.jpg'},
          'serviceType': 'maintenance',
          'priority': 'urgent',
          'issueCategory': 'noise_or_leak',
          'siteDetails': {'landmark': 'Blue gate opposite the temple', 'mapLink': 'https://maps.example/x', 'contactName': 'Sita', 'contactPhone': '9811111111', 'preferredTimeSlot': 'afternoon'},
        };

    Future<void> openDetail(WidgetTester tester, Map<String, dynamic> job, {String role = 'engineer'}) async {
      SharedPreferences.setMockInitialValues({});
      tester.view.physicalSize = const Size(1000, 5000);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      final session = AppSession()
        ..api.token = 't'
        ..user = UserSession(id: 'u1', name: 'User', role: role);
      await session.queue.load('u1');
      await tester.pumpWidget(
        MultiProvider(
          providers: [ChangeNotifierProvider<AppSession>.value(value: session), ChangeNotifierProvider<OfflineQueue>.value(value: session.queue)],
          child: MaterialApp(theme: AppTheme.dark, home: OnsiteDetailScreen(job: job, engineers: engineers)),
        ),
      );
      await tester.pump();
    }

    for (final role in ['engineer', 'firmAdmin']) {
      testWidgets('$role sees the urgent tag and everything logged about the visit', (tester) => withApi(() async {
        await openDetail(tester, logged(), role: role);
        expect(find.text('Urgent'), findsWidgets);
        expect(find.text('VISIT & SITE'), findsOneWidget);
        expect(find.text('Maintenance / servicing'), findsOneWidget);
        expect(find.text('Noise, smell or leak'), findsOneWidget);
        expect(find.text('Blue gate opposite the temple'), findsOneWidget);
        expect(find.text('Sita · 9811111111'), findsOneWidget);
        expect(find.text('Afternoon (12 – 4 pm)'), findsOneWidget);
        expect(find.text('bought 1 Mar 2025 · 24 months'), findsOneWidget);
        expect(find.text('Lucknow Electronics'), findsOneWidget);
        expect(find.widgetWithText(ScButton, 'Open map'), findsOneWidget);
        expect(find.widgetWithText(ScButton, 'Call contact'), findsOneWidget);
        expect(find.widgetWithText(ScButton, 'View invoice'), findsOneWidget);
      }));
    }

    testWidgets('an old ticket shows no empty "Visit & site" section and no urgent tag', (tester) => withApi(() async {
      await openDetail(tester, {
        '_id': 'old1',
        'ticketId': 'OS-2025-0001',
        'status': 'assigned',
        'customerDetails': {'name': 'Old', 'phone': '9876543210', 'address': 'a'},
        'productDetails': {'name': 'Fan', 'problemDescription': 'Noisy'},
      });
      expect(find.text('VISIT & SITE'), findsNothing);
      expect(find.text('Urgent'), findsNothing);
      expect(find.widgetWithText(ScButton, 'Open map'), findsNothing);
    }));

    testWidgets('the warranty months come from the product list when the ticket did not log any', (tester) => withApi(() async {
      final job = logged();
      (job['billingDetails'] as Map).remove('warrantyMonths');
      job['suggestedWarrantyMonths'] = 12;
      await openDetail(tester, job, role: 'firmAdmin');
      expect(find.text('bought 1 Mar 2025 · 12 months'), findsOneWidget);
    }));

    testWidgets('a closed ticket is no longer tagged urgent', (tester) => withApi(() async {
      await openDetail(tester, logged(status: 'closed'), role: 'firmAdmin');
      expect(find.widgetWithText(ScTag, 'Urgent'), findsNothing);
      expect(find.text('VISIT & SITE'), findsOneWidget, reason: 'what was logged is still on the record');
    }));

    testWidgets('the office edits from the ticket with the full form, filled in', (tester) => withApi(() async {
      await openDetail(tester, logged(), role: 'firmAdmin');
      // The pencil is the header's last action.
      await tester.tap(find.byType(ScIconButton).last);
      await tester.pumpAndSettle();
      expect(find.text('Edit request'), findsOneWidget);
      expect(tester.widget<TextField>(field('Landmark')).controller!.text, 'Blue gate opposite the temple');
    }));
  });

  group('sending a new ticket to a service center', () {
    setUp(() {
      centers = {
        'branches': [
          {'id': 'b1', 'name': 'Lucknow Service Center', 'code': 'LKO', 'city': 'Lucknow', 'pincode': '226001', 'status': 'active'},
          {'id': 'b2', 'name': 'Delhi Service Center', 'code': 'DEL', 'city': 'Delhi', 'pincode': '110001', 'status': 'active'},
        ],
        'suggestions': [],
      };
    });

    testWidgets('the firm office is offered its centers and the ticket stays with its own engineers unless one is picked', (tester) => withApi(() async {
      await openForm(tester);
      expect(find.text('Handled by'), findsOneWidget);
      expect(find.text("Firm's own engineers"), findsOneWidget);
      expect(find.text('Engineer'), findsOneWidget, reason: 'the firm\'s own engineers are on offer');

      await fillRequired(tester);
      await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
      await tester.pump();
      await settleIo(tester);
      expect(createCall().body.containsKey('branchId'), isFalse);
    }));

    testWidgets('picking a center sends its id and swaps the engineer list for that center\'s team', (tester) => withApi(() async {
      await openForm(tester);
      await tester.ensureVisible(find.text("Firm's own engineers"));
      await tester.tap(find.text("Firm's own engineers"));
      await tester.pumpAndSettle();
      expect(find.text('Lucknow Service Center'), findsOneWidget);
      expect(find.text('Delhi Service Center'), findsOneWidget);

      await tester.tap(find.text('Lucknow Service Center'));
      await tester.pumpAndSettle();
      expect(find.textContaining('The ticket goes to Lucknow Service Center'), findsOneWidget);
      expect(find.text('Engineer'), findsNothing, reason: 'Ravi is on the firm\'s own team, not this center\'s');
      expect(find.textContaining('has no active engineers yet; it can assign one itself'), findsOneWidget);

      await fillRequired(tester);
      await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
      await tester.pump();
      await settleIo(tester);
      expect(createCall().body['branchId'], 'b1');
      expect(createCall().body.containsKey('assignment'), isFalse);
    }));

    testWidgets('a center\'s own engineer can be assigned straight away', (tester) => withApi(() async {
      final team = <Map<String, dynamic>>[
        {'id': 'e1', 'name': 'Ravi Kumar', 'area': 'North', 'status': 'active'},
        {'id': 'e5', 'name': 'Lucknow Lalit', 'area': 'Aliganj', 'status': 'active', 'branchId': 'b1'},
      ];
      SharedPreferences.setMockInitialValues({});
      tester.view.physicalSize = const Size(900, 9000);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      final session = AppSession()
        ..api.token = 't'
        ..user = UserSession(id: 'u1', name: 'User', role: 'firmAdmin');
      await session.queue.load('u1');
      await tester.pumpWidget(
        MultiProvider(
          providers: [ChangeNotifierProvider<AppSession>.value(value: session), ChangeNotifierProvider<OfflineQueue>.value(value: session.queue)],
          child: MaterialApp(theme: AppTheme.dark, home: OnsiteTicketFormScreen(engineers: team, contacts: contacts, products: products)),
        ),
      );
      await tester.pumpAndSettle();

      await tester.ensureVisible(find.text("Firm's own engineers"));
      await tester.tap(find.text("Firm's own engineers"));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Lucknow Service Center'));
      await tester.pumpAndSettle();

      await tester.ensureVisible(find.text('Assign later'));
      await tester.tap(find.text('Assign later'));
      await tester.pumpAndSettle();
      expect(find.text('Lucknow Lalit'), findsOneWidget);
      expect(find.text('Ravi Kumar'), findsNothing, reason: 'a firm engineer is not offered for a center\'s ticket');
    }));

    testWidgets('a pincode a center serves puts that center first and says so', (tester) => withApi(() async {
      centers = {
        ...centers,
        'suggestions': [
          {'branchId': 'b2', 'reason': 'Serves 110001'},
        ],
      };
      await openForm(tester);
      await tester.enterText(field('Pincode'), '110001');
      await tester.pump(const Duration(milliseconds: 700));
      await tester.pump();

      expect(centerQueries.last, 'pincode=110001');
      expect(find.textContaining('A service center serves 110001'), findsOneWidget);

      await tester.ensureVisible(find.text("Firm's own engineers"));
      await tester.tap(find.text("Firm's own engineers"));
      await tester.pumpAndSettle();
      final delhi = tester.getTopLeft(find.text('★ Delhi Service Center')).dy;
      final lucknow = tester.getTopLeft(find.text('Lucknow Service Center')).dy;
      expect(delhi, lessThan(lucknow), reason: 'the center that serves the pincode comes first');
    }));

    testWidgets('a firm without centers sees no choice at all', (tester) => withApi(() async {
      centers = {'branches': [], 'suggestions': []};
      await openForm(tester);
      expect(find.text('Handled by'), findsNothing);
      await fillRequired(tester);
      await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
      await tester.pump();
      await settleIo(tester);
      expect(createCall().body.containsKey('branchId'), isFalse);
    }));

    testWidgets('a center\'s own manager is never offered the other centers', (tester) => withApi(() async {
      await openForm(tester, role: 'branchManager');
      expect(find.text('Handled by'), findsNothing);
      expect(centerQueries, isEmpty, reason: 'the list is not even requested');
      await fillRequired(tester);
      await tester.tap(find.widgetWithText(ScButton, 'Create ticket'));
      await tester.pump();
      await settleIo(tester);
      expect(createCall().body.containsKey('branchId'), isFalse, reason: 'the server files it under their own center');
    }));
  });
}
