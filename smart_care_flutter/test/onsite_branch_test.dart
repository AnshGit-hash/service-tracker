import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/offline_queue.dart';
import 'package:smart_care_flutter/core/onsite_branch.dart';
import 'package:smart_care_flutter/core/session.dart';
import 'package:smart_care_flutter/dashboard/shared/onsite_doa_card.dart';
import 'package:smart_care_flutter/dashboard/shared/onsite_parts_cards.dart';
import 'package:smart_care_flutter/theme/app_theme.dart';
import 'package:smart_care_flutter/theme/ph_icons.dart';

Map<String, dynamic> job(String id, String status, {String? branchId, String? branchName, String? engineerId, String? engineerName, Map<String, dynamic>? fulfilledBy}) => {
  '_id': id,
  'ticketId': 'OS-$id',
  'status': status,
  'branchId': ?branchId,
  'branchName': ?branchName,
  'assignedEngineerId': ?engineerId,
  'assignedEngineerName': engineerName ?? 'Unassigned',
  'fulfilledBy': ?fulfilledBy,
};

void main() {
  group('who a job belongs to', () {
    test('an open job follows its current center and engineer', () {
      final o = ticketOwnerOf(job('1', 'assigned', branchId: 'b1', branchName: 'Lucknow', engineerId: 'e1', engineerName: 'Ravi'));
      expect(o.branchId, 'b1');
      expect(o.branchName, 'Lucknow');
      expect(o.engineerId, 'e1');
      expect(o.engineerName, 'Ravi');
    });

    test('"Unassigned" is not an engineer', () {
      final o = ticketOwnerOf(job('1', 'open'));
      expect(o.engineerName, isNull);
      expect(o.branchId, isNull);
    });

    test('a closed job stays with whoever fulfilled it, even after the engineer moved on', () {
      final o = ticketOwnerOf(job('1', 'closed', branchId: 'b2', branchName: 'Delhi', engineerId: 'e9', engineerName: 'New person', fulfilledBy: {'branchId': 'b1', 'branchName': 'Lucknow', 'engineerId': 'e1', 'engineerName': 'Ravi'}));
      expect(o.branchId, 'b1');
      expect(o.engineerName, 'Ravi');
    });
  });

  group('grouping by center, then engineer', () {
    final jobs = [
      job('1', 'assigned', branchId: 'b2', branchName: 'Delhi', engineerId: 'e3', engineerName: 'Zara'),
      job('2', 'closed', branchId: 'b1', branchName: 'Lucknow', engineerId: 'e1', engineerName: 'Ravi', fulfilledBy: {'branchId': 'b1', 'branchName': 'Lucknow', 'engineerId': 'e1', 'engineerName': 'Ravi'}),
      job('3', 'work_in_progress', branchId: 'b1', branchName: 'Lucknow', engineerId: 'e1', engineerName: 'Ravi'),
      job('4', 'assigned', branchId: 'b1', branchName: 'Lucknow', engineerId: 'e2', engineerName: 'Asha'),
      job('5', 'assigned', engineerId: 'e7', engineerName: 'Firm engineer'),
      job('6', 'open'),
      job('7', 'cancelled'),
    ];

    test('centers A-Z, then the firm\'s own engineers, then jobs not routed yet', () {
      final groups = groupJobsByCenterAndEngineer(jobs);
      expect(groups.map((g) => g.name), ['Delhi', 'Lucknow', 'Firm (own engineers)', 'Not assigned yet']);
      expect(groups.map((g) => g.kind), [CenterKind.center, CenterKind.center, CenterKind.firm, CenterKind.unrouted]);
    });

    test('inside a center engineers are A-Z and each carries its own open/closed count', () {
      final lucknow = groupJobsByCenterAndEngineer(jobs).firstWhere((g) => g.name == 'Lucknow');
      expect(lucknow.engineers.map((e) => e.engineerName), ['Asha', 'Ravi']);
      final ravi = lucknow.engineers.last;
      expect(ravi.jobs.length, 2);
      expect(ravi.open, 1);
      expect(ravi.closed, 1);
      expect(lucknow.open, 2);
      expect(lucknow.closed, 1);
      expect(lucknow.total, 3);
    });

    test('a cancelled job with no owner lands with the firm, not in "not assigned yet", and isn\'t counted open', () {
      final firm = groupJobsByCenterAndEngineer(jobs).firstWhere((g) => g.kind == CenterKind.firm);
      expect(firm.total, 2);
      expect(firm.open, 1);
    });

    test('no jobs, no groups', () => expect(groupJobsByCenterAndEngineer([]), isEmpty));
  });

  group('the center filter', () {
    final a = job('1', 'open', branchId: 'b1', branchName: 'Lucknow');
    final b = job('2', 'open');
    test('all lets everything through', () {
      expect(matchesCenterFilter(a, kAllCenters), isTrue);
      expect(matchesCenterFilter(b, kAllCenters), isTrue);
    });
    test('firm-only keeps jobs with no center', () {
      expect(matchesCenterFilter(a, kFirmOnly), isFalse);
      expect(matchesCenterFilter(b, kFirmOnly), isTrue);
    });
    test('a center id keeps only its jobs', () {
      expect(matchesCenterFilter(a, 'b1'), isTrue);
      expect(matchesCenterFilter(a, 'b2'), isFalse);
      expect(matchesCenterFilter(b, 'b1'), isFalse);
    });
    test('the options are the centers that actually have jobs, A-Z', () {
      final opts = centerOptionsOf([a, job('3', 'open', branchId: 'b0', branchName: 'Agra'), b, job('4', 'open', branchId: 'b1', branchName: 'Lucknow')]);
      expect(opts.map((o) => o.label), ['Agra', 'Lucknow']);
      expect(opts.map((o) => o.value), ['b0', 'b1']);
    });
  });

  group('wording on a job', () {
    test('the center name, or nothing for the firm\'s own team', () {
      expect(centerNameOf(job('1', 'open', branchId: 'b1', branchName: 'Lucknow')), 'Lucknow');
      expect(centerNameOf(job('1', 'open', branchId: 'b1')), 'Service center');
      expect(centerNameOf(job('1', 'open')), isNull);
    });

    test('who fulfilled it', () {
      expect(fulfilledByTextOf(job('1', 'closed', fulfilledBy: {'engineerName': 'Ravi', 'branchName': 'Lucknow'})), 'Ravi · Lucknow');
      expect(fulfilledByTextOf(job('1', 'closed', fulfilledBy: {'engineerName': 'Ravi'})), 'Ravi');
      expect(fulfilledByTextOf(job('1', 'closed', fulfilledBy: {})), isNull);
      expect(fulfilledByTextOf(job('1', 'open')), isNull);
    });

    test('a job can be moved to another center only before the visit starts', () {
      expect(canRouteToCenter(job('1', 'open')), isTrue);
      expect(canRouteToCenter(job('1', 'assigned')), isTrue);
      for (final s in ['engineer_en_route', 'work_in_progress', 'on_hold', 'awaiting_part', 'doa', 'closed', 'cancelled']) {
        expect(canRouteToCenter(job('1', s)), isFalse, reason: s);
      }
    });
  });

  group('centers offered for a pincode', () {
    final response = {
      'branches': [
        {'id': 'b1', 'name': 'Lucknow', 'code': 'LKO', 'city': 'Lucknow', 'pincode': '226001', 'status': 'active'},
        {'id': 'b2', 'name': 'Agra', 'status': 'active'},
        {'id': 'b3', 'name': 'Closed centre', 'status': 'inactive'},
        {'name': 'No id', 'status': 'active'},
      ],
      'suggestions': [
        {'branchId': 'b1', 'reason': 'Serves pincode 226001'},
      ],
    };

    test('only active ones, suggested first, then A-Z', () {
      final list = centerOptionsFromResponse(response);
      expect(list.map((c) => c.id), ['b1', 'b2']);
      expect(list.first.suggestedReason, 'Serves pincode 226001');
      expect(list.last.suggestedReason, isNull);
    });

    test('the label carries the city and code when there are some', () {
      final list = centerOptionsFromResponse(response);
      expect(list.first.label, 'Lucknow — Lucknow · LKO');
      expect(list.last.label, 'Agra');
    });

    test('garbage reads as no centers', () {
      expect(centerOptionsFromResponse(null), isEmpty);
      expect(centerOptionsFromResponse('nope'), isEmpty);
      expect(centerOptionsFromResponse({'branches': 5}), isEmpty);
    });
  });

  group('transfers', () {
    Map<String, dynamic> t(String status, String direction) => {'status': status, 'direction': direction, 'branchName': 'Lucknow'};

    test('the route reads from the sender to the receiver', () {
      expect(transferRouteText(t('in_transit', 'to_branch')), 'Firm → Lucknow');
      expect(transferRouteText(t('in_transit', 'to_firm')), 'Lucknow → Firm');
    });

    test('a center confirms only what the firm sent to it', () {
      expect(canReceiveTransfer(t('in_transit', 'to_branch'), isBranchSide: true), isTrue);
      expect(canReceiveTransfer(t('in_transit', 'to_firm'), isBranchSide: true), isFalse);
    });

    test('the firm confirms anything in transit, but nothing already settled', () {
      expect(canReceiveTransfer(t('in_transit', 'to_branch'), isBranchSide: false), isTrue);
      expect(canReceiveTransfer(t('in_transit', 'to_firm'), isBranchSide: false), isTrue);
      expect(canReceiveTransfer(t('received', 'to_firm'), isBranchSide: false), isFalse);
      expect(canReceiveTransfer(t('cancelled', 'to_branch'), isBranchSide: true), isFalse);
    });

    test('a center calls off only what it sent back; the firm calls off any in transit', () {
      expect(canCancelTransfer(t('in_transit', 'to_firm'), isBranchSide: true), isTrue);
      expect(canCancelTransfer(t('in_transit', 'to_branch'), isBranchSide: true), isFalse);
      expect(canCancelTransfer(t('in_transit', 'to_branch'), isBranchSide: false), isTrue);
      expect(canCancelTransfer(t('received', 'to_branch'), isBranchSide: false), isFalse);
    });

    test('what is inside a transfer', () {
      expect(transferItemsSummary({'items': []}), 'No items');
      expect(
        transferItemsSummary({
          'items': [
            {'kind': 'unit', 'name': 'Split AC', 'serialNumber': 'SN1'},
            {'kind': 'part', 'name': 'Capacitor', 'quantity': 4},
            {'kind': 'part', 'name': 'Fan motor', 'quantity': 1, 'condition': 'faulty'},
          ],
        }),
        '1 unit (Split AC · SN1), Capacitor ×4, Fan motor ×1 (faulty)',
      );
      expect(
        transferItemsSummary({
          'items': [
            {'kind': 'unit', 'name': 'A', 'serialNumber': '1'},
            {'kind': 'unit', 'name': 'B', 'serialNumber': '2'},
          ],
        }),
        '2 units',
      );
    });
  });

  group('stock wording', () {
    test('movement deltas', () {
      expect(movementDeltaText({'goodDelta': 5, 'faultyDelta': 0}), '+5 good');
      expect(movementDeltaText({'goodDelta': -1, 'faultyDelta': 1}), '−1 good, +1 faulty');
      expect(movementDeltaText({'goodDelta': 0, 'faultyDelta': 0}), 'No change');
    });

    test('movement types: the known ones are plain English, the rest are tidied', () {
      expect(movementTypeLabel('issued'), 'Issued to a job');
      expect(movementTypeLabel('faulty_collected'), 'Faulty part collected');
      expect(movementTypeLabel('something_new'), 'something new');
    });

    test('why a unit is in its state', () {
      expect(branchUnitNote({'status': 'used', 'usedInTicket': 'OS-1', 'usedByCustomerName': 'Rahul'}), 'Handed over on OS-1 · Rahul');
      expect(branchUnitNote({'status': 'faulty', 'faultyFromTicket': 'OS-2'}), 'Dead unit from OS-2');
      expect(branchUnitNote({'status': 'returned', 'returnedOnTransfer': 'BT-2026-0001'}), 'Sent back on BT-2026-0001');
      expect(branchUnitNote({'status': 'available'}), isNull);
    });

    test('a firm unit that was sent to a center says where', () {
      expect(replacementAtCenterText({'atBranch': 'Lucknow', 'branchTransferNo': 'BT-2026-0002'}), 'At Lucknow · BT-2026-0002');
      expect(replacementAtCenterText({'atBranch': 'Lucknow'}), 'At Lucknow');
      expect(replacementAtCenterText({'atBranch': null}), isNull);
      expect(replacementAtCenterText({}), isNull);
    });
  });

  group('parts and DOA units taken from a center', () {
    test('issued parts, with quantities only when more than one', () {
      final p = {
        'issuedFromStock': [
          {'name': 'Capacitor', 'quantity': 2},
          {'name': 'Fan motor', 'quantity': 1},
        ],
      };
      expect(issuedFromStockText(p), 'Capacitor ×2, Fan motor');
      expect(issuedFromStockLine(p, centerName: 'Lucknow'), 'Issued from Lucknow stock: Capacitor ×2, Fan motor');
      expect(issuedFromStockLine(p), 'Issued from the center\'s stock: Capacitor ×2, Fan motor');
      expect(issuedFromStockText({}), isNull);
      expect(issuedFromStockLine({'issuedFromStock': []}), isNull);
    });

    test('faulty parts collected once the job closed', () {
      expect(
        faultyCollectedLine({
          'faultyCollected': {
            'items': [
              {'name': 'Capacitor', 'quantity': 2},
            ],
          },
        }),
        'Replaced parts added to the center\'s faulty stock: Capacitor ×2',
      );
      expect(faultyCollectedLine({}), isNull);
      expect(faultyCollectedLine({'faultyCollected': {'items': []}}), isNull);
    });

    test('where a DOA unit came from, and where the dead one went', () {
      expect(doaStockSourceLine({'stockSource': 'branch', 'branchId': 'b1'}, centerName: 'Lucknow'), 'Lucknow stock');
      expect(doaStockSourceLine({'stockSource': 'branch'}), 'The service center\'s stock');
      expect(doaStockSourceLine({'stockSource': 'firm'}), isNull);
      expect(doaStockSourceLine(null), isNull);
      expect(doaFaultyAtCenterLine({'faultyUnitStockedAtBranch': true}, centerName: 'Lucknow'), 'The dead unit was added to Lucknow\'s faulty stock.');
      expect(doaFaultyAtCenterLine({'faultyUnitStocked': true}), isNull);
    });
  });

  group('the stock a part request can use', () {
    final response = {
      'success': true,
      'branchId': 'b1',
      'branchName': 'Lucknow',
      'parts': [
        {'id': 'p1', 'name': 'Capacitor', 'goodQty': 5},
        {'id': 'p2', 'name': 'Fan motor', 'goodQty': 0, 'faultyQty': 3},
      ],
      'suggestions': [
        {'requestedName': 'Capacitor', 'quantity': 8, 'partId': 'p1', 'enough': false},
        {'requestedName': 'Gasket', 'quantity': 1, 'partId': null, 'enough': false},
      ],
    };

    test('only parts with good stock count, and a suggestion never asks for more than is on hand', () {
      final o = StockIssueOptions.fromJson(response);
      expect(o.usable, isTrue);
      expect(o.branchName, 'Lucknow');
      expect(o.onHand.map((p) => p.name), ['Capacitor']);
      expect(o.startingQuantity(o.onHand.first), 5);
    });

    test('a ticket with no center, an empty shelf or garbage is not usable', () {
      expect(StockIssueOptions.fromJson({'branchId': null, 'parts': [], 'suggestions': []}).usable, isFalse);
      expect(StockIssueOptions.fromJson({'branchId': 'b1', 'parts': [{'id': 'p', 'name': 'X', 'goodQty': 0}]}).usable, isFalse);
      expect(StockIssueOptions.fromJson(null).usable, isFalse);
    });

    test('nothing is pre-filled for a part nobody asked for', () {
      final o = StockIssueOptions.fromJson({
        'branchId': 'b1',
        'parts': [{'id': 'p9', 'name': 'Other', 'goodQty': 4}],
        'suggestions': [],
      });
      expect(o.startingQuantity(o.onHand.first), 0);
    });
  });

  group('part card: issuing from the center\'s shelf', () {
    final calls = <({String method, String path, Map<String, dynamic> body})>[];
    Map<String, dynamic> stockPayload = {};
    int stockStatus = 200;

    setUp(() {
      calls.clear();
      stockStatus = 200;
      stockPayload = {
        'success': true,
        'branchId': 'b1',
        'branchName': 'Lucknow',
        'parts': [
          {'id': 'p1', 'name': 'Capacitor', 'goodQty': 5},
          {'id': 'p2', 'name': 'Fan motor', 'goodQty': 0},
        ],
        'suggestions': [
          {'requestedName': 'Capacitor', 'quantity': 2, 'partId': 'p1', 'enough': true},
        ],
      };
    });

    Future<void> withApi(Future<void> Function() body) => http.runWithClient(body, () => MockClient((req) async {
          calls.add((method: req.method, path: req.url.path, body: req.body.isEmpty ? <String, dynamic>{} : Map<String, dynamic>.from(jsonDecode(req.body) as Map)));
          if (req.url.path.endsWith('/stock-options')) {
            return http.Response(jsonEncode(stockStatus == 200 ? stockPayload : {'error': 'Not allowed'}), stockStatus, headers: {'content-type': 'application/json'});
          }
          return http.Response(jsonEncode({'success': true}), 200, headers: {'content-type': 'application/json'});
        }));

    Map<String, dynamic> quotedPart() => {
      '_id': 'part1',
      'status': 'quoted',
      'items': [
        {'name': 'Capacitor', 'quantity': 2},
      ],
      'photos': <String>[],
      'requestedAt': '2026-09-20T05:00:00.000Z',
      'quote': {'partsCost': 100, 'serviceCharge': 0, 'collectFromCustomer': 0},
    };

    Map<String, dynamic> centerJob({bool withCenter = true, Map<String, dynamic>? part}) => {
      '_id': 'job1',
      'ticketId': 'OS-2026-0001',
      'status': 'awaiting_part',
      if (withCenter) 'branchId': 'b1',
      if (withCenter) 'branchName': 'Lucknow',
      'partRequests': [part ?? quotedPart()],
    };

    Future<void> pump(WidgetTester tester, Map<String, dynamic> j) async {
      SharedPreferences.setMockInitialValues({});
      tester.view.physicalSize = const Size(1000, 4000);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      final session = AppSession()
        ..api.token = 't'
        ..user = UserSession(id: 'u1', name: 'Manager', role: 'branchManager');
      await session.queue.load('u1');
      await tester.pumpWidget(
        MultiProvider(
          providers: [ChangeNotifierProvider<AppSession>.value(value: session), ChangeNotifierProvider<OfflineQueue>.value(value: session.queue)],
          child: MaterialApp(theme: AppTheme.dark, home: Scaffold(body: SingleChildScrollView(child: Padding(padding: const EdgeInsets.all(16), child: OnsitePartsCard(job: j, isEngineer: false, onChanged: () {}))))),
        ),
      );
      await tester.pump();
    }

    Future<void> settle(WidgetTester tester) async {
      await tester.pump(const Duration(milliseconds: 50));
      await tester.pump(const Duration(milliseconds: 400));
    }

    testWidgets('the sheet lists the shelf, pre-fills the match, and sends issueFromStock', (tester) async {
      await withApi(() async {
        await pump(tester, centerJob());
        await tester.tap(find.text('Mark as sent to the engineer'));
        await settle(tester);

        expect(calls.first.method, 'GET');
        expect(calls.first.path, '/api/on-site/requests/job1/part-requests/part1/stock-options');
        expect(find.text('Capacitor'), findsWidgets);
        expect(find.textContaining('5 in stock'), findsOneWidget);
        expect(find.textContaining('matches this request'), findsOneWidget);
        expect(find.text('Fan motor'), findsNothing, reason: 'nothing good on the shelf');
        expect(find.textContaining('takes 2 off the center'), findsOneWidget);

        await tester.tap(find.text('Mark sent'));
        await settle(tester);

        final dispatch = calls.last;
        expect(dispatch.method, 'POST');
        expect(dispatch.path, '/api/on-site/requests/job1/part-requests/part1/dispatch');
        expect(dispatch.body['issueFromStock'], [
          {'partId': 'p1', 'quantity': 2},
        ]);
      });
    });

    testWidgets('lowering the quantity to zero sends the part without touching stock', (tester) async {
      await withApi(() async {
        await pump(tester, centerJob());
        await tester.tap(find.text('Mark as sent to the engineer'));
        await settle(tester);

        for (var i = 0; i < 2; i++) {
          await tester.tap(find.byIcon(PhosphorIconsRegular.minus).first);
          await tester.pump();
        }
        expect(find.textContaining('Nothing is taken from stock'), findsOneWidget);

        await tester.tap(find.text('Mark sent'));
        await settle(tester);

        expect(calls.last.path, endsWith('/dispatch'));
        expect(calls.last.body.containsKey('issueFromStock'), isFalse);
      });
    });

    testWidgets('a firm ticket skips the lookup and shows the plain "mark as sent" form', (tester) async {
      await withApi(() async {
        await pump(tester, centerJob(withCenter: false));
        await tester.tap(find.text('Mark as sent to the engineer'));
        await settle(tester);

        expect(calls.where((c) => c.path.endsWith('/stock-options')), isEmpty);
        expect(find.text('Expected on (optional)'), findsOneWidget);
        expect(find.textContaining('in stock'), findsNothing);
      });
    });

    testWidgets('a center with nothing good on the shelf also gets the plain form', (tester) async {
      stockPayload['parts'] = [
        {'id': 'p1', 'name': 'Capacitor', 'goodQty': 0},
      ];
      await withApi(() async {
        await pump(tester, centerJob());
        await tester.tap(find.text('Mark as sent to the engineer'));
        await settle(tester);

        expect(calls.first.path, endsWith('/stock-options'));
        expect(find.text('Expected on (optional)'), findsOneWidget);
        expect(find.textContaining('in stock'), findsNothing);
      });
    });

    testWidgets('if the lookup fails nothing is sent', (tester) async {
      stockStatus = 403;
      await withApi(() async {
        await pump(tester, centerJob());
        await tester.tap(find.text('Mark as sent to the engineer'));
        await settle(tester);

        expect(calls.where((c) => c.path.endsWith('/dispatch')), isEmpty);
        expect(find.text('Mark sent'), findsNothing);
      });
    });

    testWidgets('a sent part shows what the center issued, and the faulty ones collected afterwards', (tester) async {
      final p = quotedPart()
        ..['status'] = 'received'
        ..['issuedFromStock'] = [
          {'name': 'Capacitor', 'quantity': 2},
        ]
        ..['faultyCollected'] = {
          'items': [
            {'name': 'Capacitor', 'quantity': 2},
          ],
        };
      await pump(tester, centerJob(part: p));
      expect(find.text('Issued from Lucknow stock: Capacitor ×2'), findsOneWidget);
      expect(find.text('Replaced parts added to the center\'s faulty stock: Capacitor ×2'), findsOneWidget);
    });

    testWidgets('a part from elsewhere shows no stock lines', (tester) async {
      await pump(tester, centerJob());
      expect(find.textContaining('Issued from'), findsNothing);
      expect(find.textContaining('faulty stock'), findsNothing);
    });
  });

  group('DOA card: where the new unit came from', () {
    Map<String, dynamic> doaJob(Map<String, dynamic> doa) => {
      '_id': 'job1',
      'ticketId': 'OS-2026-0002',
      'status': 'closed',
      'branchId': 'b1',
      'branchName': 'Lucknow',
      'doaRequests': [doa],
    };

    Future<void> pump(WidgetTester tester, Map<String, dynamic> j) async {
      SharedPreferences.setMockInitialValues({});
      tester.view.physicalSize = const Size(1000, 4000);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      final session = AppSession()
        ..api.token = 't'
        ..user = UserSession(id: 'u1', name: 'Manager', role: 'branchManager');
      await session.queue.load('u1');
      await tester.pumpWidget(
        MultiProvider(
          providers: [ChangeNotifierProvider<AppSession>.value(value: session), ChangeNotifierProvider<OfflineQueue>.value(value: session.queue)],
          child: MaterialApp(theme: AppTheme.dark, home: Scaffold(body: SingleChildScrollView(child: Padding(padding: const EdgeInsets.all(16), child: OnsiteDoaCard(job: j, isEngineer: false, onChanged: () {}))))),
        ),
      );
      await tester.pump();
    }

    Map<String, dynamic> delivered({String source = 'branch', bool deadUnitAtCenter = true}) => {
      '_id': 'doa1',
      'status': 'delivered',
      'faultySerialNumber': 'OLD-1',
      'productName': 'Split AC',
      'reason': 'Seized',
      'photos': <String>[],
      'requestedAt': '2026-09-20T05:00:00.000Z',
      'deliveredAt': '2026-09-21T05:00:00.000Z',
      'replacement': {'serialNumber': 'NEW-1', 'productName': 'Split AC', 'stockSource': source, if (source == 'branch') 'branchId': 'b1'},
      if (deadUnitAtCenter) 'faultyUnitStockedAtBranch': true,
    };

    testWidgets('a unit from the center\'s shelf names the center, and says the dead unit stayed there', (tester) async {
      await pump(tester, doaJob(delivered()));
      expect(find.text('Taken from'), findsOneWidget);
      expect(find.text('Lucknow stock'), findsOneWidget);
      expect(find.text('The dead unit was added to Lucknow\'s faulty stock.'), findsOneWidget);
    });

    testWidgets('a unit from the firm\'s replacement stock has neither line', (tester) async {
      await pump(tester, doaJob(delivered(source: 'firm', deadUnitAtCenter: false)));
      expect(find.text('Taken from'), findsNothing);
      expect(find.textContaining('faulty stock'), findsNothing);
    });
  });
}
