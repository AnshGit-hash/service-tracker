import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/session.dart';
import 'package:smart_care_flutter/dashboard/shared/sign_out.dart';

// QA: sign-out confirmation (QA batch 2). Warns when updates are unsent; Cancel keeps the session.
void main() {
  Future<AppSession> pump(WidgetTester t, {int queued = 0}) async {
    SharedPreferences.setMockInitialValues({});
    final s = AppSession()..user = UserSession(id: 'u1', name: 'E', role: 'engineer')..api.token = 'tok';
    await s.queue.load('u1');
    for (var i = 0; i < queued; i++) {
      // refused connection: the step is queued
      s.api.baseUrl = 'http://127.0.0.1:1';
      await t.runAsync(() => s.queue.perform(label: 'x$i', method: 'POST', path: '/api/on-site/requests/j$i/status', body: {'status': 'on_hold'}, key: 'j$i'));
    }
    await t.pumpWidget(MaterialApp(home: Builder(builder: (c) => TextButton(onPressed: () => confirmSignOut(c, s), child: const Text('go')))));
    await t.tap(find.text('go'));
    await t.pumpAndSettle();
    return s;
  }

  testWidgets('with nothing waiting: plain confirm; Cancel keeps the session', (t) async {
    final s = await pump(t);
    expect(find.text('Sign out?'), findsOneWidget);
    await t.tap(find.text('Cancel'));
    await t.pumpAndSettle();
    expect(s.signedIn, isTrue);
    expect(s.api.token, 'tok');
  });
  // The unsent-updates variant needs real sockets: covered on the simulator (integration_test/batch2_ui_test.dart).
}
