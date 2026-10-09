import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/session.dart';
import 'package:smart_care_flutter/dashboard/shared/edit_profile_sheet.dart';
import 'package:smart_care_flutter/public/track_screen.dart';
import 'package:smart_care_flutter/theme/app_theme.dart';
import 'package:smart_care_flutter/widgets/common.dart';

void main() {
  final received = <({String method, String path, Map<String, dynamic> body})>[];
  late http.Response Function(http.Request) answer;

  setUp(() {
    received.clear();
    answer = (_) => http.Response('{}', 200, headers: {'content-type': 'application/json'});
  });

  Future<void> withApi(Future<void> Function() body) => http.runWithClient(body, () => MockClient((req) async {
        received.add((method: req.method, path: req.url.path, body: req.body.isEmpty ? <String, dynamic>{} : Map<String, dynamic>.from(jsonDecode(req.body) as Map)));
        return answer(req);
      }));

  http.Response jsonRes(int status, Object body) => http.Response(jsonEncode(body), status, headers: {'content-type': 'application/json'});

  Future<AppSession> pumpProfile(WidgetTester tester) async {
    SharedPreferences.setMockInitialValues({});
    tester.view.physicalSize = const Size(1000, 3000);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final session = AppSession()
      ..api.token = 't'
      ..user = UserSession(id: 'u1', name: 'Asha', role: 'customer', email: 'asha@x.in', phone: '9876543210', branchId: 'b1', permissions: const ['rma']);
    await tester.pumpWidget(
      ChangeNotifierProvider<AppSession>.value(
        value: session,
        child: MaterialApp(
          theme: AppTheme.dark,
          home: Builder(builder: (context) => Scaffold(body: TextButton(onPressed: () => showEditProfileSheet(context, session), child: const Text('open')))),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    return session;
  }

  Finder field(String label) => find.descendant(of: find.ancestor(of: find.text(label), matching: find.byType(ScField)), matching: find.byType(TextField));

  group('edit profile', () {
    testWidgets('an unchanged phone is not sent, and the phone OTP row stays hidden', (tester) => withApi(() async {
      await pumpProfile(tester);
      await tester.enterText(field('Name'), 'Asha K');
      await tester.tap(find.widgetWithText(ScButton, 'Save changes'));
      await tester.pumpAndSettle();

      expect(received.single.body, {'name': 'Asha K'});
      expect(find.text('Send OTP'), findsNothing);
    }));

    testWidgets('a new password needs the current password, which is sent as currentPassword', (tester) => withApi(() async {
      await pumpProfile(tester);
      await tester.enterText(field('New password (optional)'), 'newsecret');
      await tester.tap(find.widgetWithText(ScButton, 'Save changes'));
      await tester.pump();
      expect(find.textContaining('Enter your current password'), findsOneWidget);
      expect(received, isEmpty);

      await tester.enterText(field('Current password (only to change it)'), 'oldsecret');
      await tester.tap(find.widgetWithText(ScButton, 'Save changes'));
      await tester.pumpAndSettle();
      expect(received.single.body, {'password': 'newsecret', 'currentPassword': 'oldsecret'});
    }));

    testWidgets('changing the phone: Send OTP calls phone-otp, then phone + phoneOtp are saved', (tester) => withApi(() async {
      final session = await pumpProfile(tester);
      await tester.enterText(field('Phone'), '9123456780');
      await tester.pump();
      // saving without a code is refused locally
      await tester.tap(find.widgetWithText(ScButton, 'Save changes'));
      await tester.pump();
      expect(received, isEmpty);

      answer = (_) => jsonRes(200, {'message': 'sent', 'maskedPhone': '******6780'});
      await tester.tap(find.widgetWithText(ScButton, 'Send OTP'));
      await tester.pumpAndSettle();
      expect(received.single.path, '/api/profile/phone-otp');
      expect(received.single.body, {'phone': '9123456780'});
      expect(find.textContaining('******6780'), findsOneWidget);

      answer = (_) => jsonRes(200, {'message': 'ok'});
      await tester.enterText(field('Code sent to the new number'), '123456');
      await tester.tap(find.widgetWithText(ScButton, 'Save changes'));
      await tester.pumpAndSettle();
      expect(received.last.path, '/api/profile/update');
      expect(received.last.body, {'phone': '9123456780', 'phoneOtp': '123456'});
      expect(session.user!.phone, '9123456780');
      expect(session.user!.branchId, 'b1', reason: 'editing the profile must not drop the branch');
      expect(session.user!.permissions, ['rma']);
    }));

    testWidgets('a rejected password does not lose the name edit, and the real error is shown', (tester) => withApi(() async {
      final session = await pumpProfile(tester);
      answer = (req) {
        final body = jsonDecode(req.body) as Map;
        return body.containsKey('currentPassword') ? jsonRes(400, {'error': 'Current password is incorrect.', 'code': 'CURRENT_PASSWORD_INVALID'}) : jsonRes(200, {});
      };
      await tester.enterText(field('Name'), 'Asha K');
      await tester.enterText(field('Current password (only to change it)'), 'wrong');
      await tester.enterText(field('New password (optional)'), 'newsecret');
      await tester.tap(find.widgetWithText(ScButton, 'Save changes'));
      await tester.pumpAndSettle();

      expect(received.map((r) => r.body.keys.toList()), [['name'], ['password', 'currentPassword']], reason: 'details saved first, security fields separately');
      expect(session.user!.name, 'Asha K');
      expect(find.textContaining('Current password is incorrect.'), findsOneWidget);
      expect(find.textContaining('details were saved'), findsOneWidget);
      expect(find.text('Edit profile'), findsOneWidget, reason: 'the sheet stays open so nothing typed is lost');
    }));
  });

  group('public tracker', () {
    testWidgets('a minimal public reply renders without placeholder dashes', (tester) => withApi(() async {
      SharedPreferences.setMockInitialValues({});
      answer = (_) => jsonRes(200, {
            'rmaCode': '2026-K7M2QX',
            'status': 'in_for_service',
            'createdAt': '2026-10-01T10:00:00.000Z',
            'updatedAt': '2026-10-02T10:00:00.000Z',
            'servicedProducts': [
              {'productName': 'Router', 'model': 'R-1', 'items': [{'serialNumber': '****1234', 'status': 'in_for_service'}]},
            ],
            'firmInfo': {'name': 'Acme Repairs'},
          });
      final session = AppSession();
      await tester.pumpWidget(ChangeNotifierProvider<AppSession>.value(value: session, child: MaterialApp(theme: AppTheme.dark, home: const TrackScreen())));
      await tester.enterText(find.byType(TextField), '2026-k7m2qx');
      await tester.tap(find.widgetWithText(ScButton, 'Track repair'));
      await tester.pumpAndSettle();

      expect(received.single.path, '/api/public/service-requests/2026-K7M2QX');
      expect(find.text('2026-K7M2QX'), findsOneWidget);
      expect(find.text('****1234'), findsOneWidget);
      expect(find.text('Requester'), findsNothing);
      expect(find.text('—'), findsNothing);
      expect(find.text('Acme Repairs'), findsWidgets);
    }));

    testWidgets('a 429 shows the server message and the wait', (tester) => withApi(() async {
      SharedPreferences.setMockInitialValues({});
      answer = (_) => jsonRes(429, {'error': 'Too many lookups.', 'retryAfterSeconds': 45});
      await tester.pumpWidget(ChangeNotifierProvider<AppSession>.value(value: AppSession(), child: MaterialApp(theme: AppTheme.dark, home: const TrackScreen())));
      await tester.enterText(find.byType(TextField), '2026-K7M2QX');
      await tester.tap(find.widgetWithText(ScButton, 'Track repair'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Too many lookups. Try again in 45 seconds.'), findsOneWidget);
    }));
  });
}
