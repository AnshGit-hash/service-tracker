import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:provider/provider.dart';
import 'package:smart_care_flutter/core/secure_store.dart';
import 'package:smart_care_flutter/core/session.dart';
import 'package:smart_care_flutter/main.dart' as app;
import 'package:smart_care_flutter/widgets/common.dart';

import 'qa_support.dart';

/// Batch-2 QA, UI level on the iOS simulator (debug build, real keychain, real local server through the fault proxy).
void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  late Map<String, dynamic> info;
  setUpAll(() async {
    await setMode('ok');
    await control('/clearratelimits');
    info = await jobsInfo();
  });
  tearDownAll(() async => setMode('ok'));

  Future<void> settle(WidgetTester t, [int ms = 1500]) async {
    for (var i = 0; i < ms ~/ 100; i++) {
      await t.pump(const Duration(milliseconds: 100));
    }
  }

  Finder fieldFor(String label) => find.descendant(of: find.ancestor(of: find.text(label), matching: find.byType(ScField)).first, matching: find.byType(TextField));
  Future<void> typeIn(WidgetTester t, String label, String text) async {
    final f = fieldFor(label);
    await t.ensureVisible(f);
    await t.enterText(f, text);
    await t.pump(const Duration(milliseconds: 100));
  }

  Future<void> tapText(WidgetTester t, String text, {int settleMs = 1200}) async {
    final f = find.text(text).hitTestable();
    await t.ensureVisible(find.text(text).first);
    await t.tap(f.first);
    await settle(t, settleMs);
  }

  Future<void> shot(WidgetTester t, String name) async {
    try {
      await binding.takeScreenshot(name);
    } catch (_) {}
  }

  Future<void> loginUi(WidgetTester t, String id, String pw) async {
    await tapText(t, 'Server settings', settleMs: 300);
    await typeIn(t, 'API server', proxyBase);
    await typeIn(t, 'Email, phone or username', id);
    await typeIn(t, 'Password', pw);
    await tapText(t, 'Sign in', settleMs: 2500);
  }

  testWidgets('U1-U6 login, profile edit, sign-out, forgot password, 429 (UI)', (t) async {
    // start from a clean device state
    await SecureStore.delete('auth_token');
    await SecureStore.delete('user_data');
    (await SharedPreferences.getInstance()).clear();

    app.main();
    await settle(t, 2000);
    expect(find.text('Server settings'), findsOneWidget, reason: 'debug build shows Server settings');
    await shot(t, 'u1-login');

    // wrong password: friendly message, nothing breaks
    await loginUi(t, info['engineer'], 'definitely-wrong');
    expect(find.textContaining('nvalid'), findsWidgets, reason: 'server message shown');
    await shot(t, 'u1-wrong-password');

    // correct login
    await typeIn(t, 'Password', info['password']);
    await tapText(t, 'Sign in', settleMs: 3000);
    expect(find.text('Jobs'), findsWidgets);
    expect(find.text('Profile'), findsWidgets);
    await shot(t, 'u1-home');

    // ---- profile ----
    await tapText(t, 'Profile');
    await tapText(t, 'Edit profile');
    await shot(t, 'u2-edit-sheet');

    // new password with the WRONG current password
    await typeIn(t, 'Current password (only to change it)', 'not-my-password');
    await typeIn(t, 'New password (optional)', 'NewPass#456');
    await tapText(t, 'Save changes', settleMs: 2000);
    expect(find.text('Your current password is incorrect.'), findsOneWidget);
    expect(find.text('Save changes'), findsOneWidget, reason: 'sheet still open, not signed out');
    await shot(t, 'u2-wrong-current');

    // right current password
    await typeIn(t, 'Current password (only to change it)', info['password']);
    await tapText(t, 'Save changes', settleMs: 2500);
    expect(find.text('Save changes'), findsNothing, reason: 'sheet closed on success');
    // the new password really works on the server
    final probe = AppSession0();
    expect(await probe.canLogin(info['engineer'], 'NewPass#456'), isTrue);

    // phone change needs a code sent to the new number
    await tapText(t, 'Edit profile');
    await typeIn(t, 'Phone', '9000000999');
    await t.pump(const Duration(milliseconds: 300));
    expect(find.text('Send OTP'), findsOneWidget);
    await tapText(t, 'Save changes', settleMs: 800);
    expect(find.textContaining('Send OTP'), findsWidgets, reason: 'refuses to save without the code');
    await tapText(t, 'Send OTP', settleMs: 2000);
    expect(find.textContaining('Code sent by WhatsApp'), findsOneWidget);
    final otp = await latestOtp('9000000999');
    expect(otp, isNotNull);
    await typeIn(t, 'Code sent to the new number', otp == '123456' ? '654321' : '123456'); // wrong code
    await tapText(t, 'Save changes', settleMs: 2000);
    expect(find.text('Save changes'), findsOneWidget, reason: 'wrong code: still open and still signed in');
    await shot(t, 'u3-wrong-phone-otp');
    await typeIn(t, 'Code sent to the new number', otp!);
    await tapText(t, 'Save changes', settleMs: 2500);
    expect(find.text('Save changes'), findsNothing);
    expect(find.text('9000000999'), findsWidgets, reason: 'profile shows the new phone');
    await shot(t, 'u3-phone-changed');

    // ---- sign-out with something waiting ----
    // (queue an update with no connection)
    await setMode('refuse');
    final ctx = t.element(find.byType(Scaffold).first);
    final s = Provider.of<AppSession>(ctx, listen: false);
    final job = (info['jobs'] as List)[0] as String;
    final r = await s.queue.perform(label: 'Job · Hold', method: 'POST', path: '/api/on-site/requests/$job/status', body: {'status': 'on_hold', 'holdReason': 'ui test hold'}, key: job);
    expect(r.outcome.name, 'queued');
    await settle(t, 300);
    await setMode('ok');
    await tapText(t, 'Sign out');
    expect(find.text('Unsent updates will be lost'), findsOneWidget);
    await shot(t, 'u4-signout-with-queue');
    await tapText(t, 'Stay signed in');
    expect(find.text('Profile'), findsWidgets);
    expect(s.signedIn, isTrue);
    expect(s.queue.count, 1);
    await tapText(t, 'Sign out');
    await tapText(t, 'Sign out and discard', settleMs: 2000);
    expect(find.text('Sign in'), findsWidgets, reason: 'back at the login screen');
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getKeys().any((k) => k.startsWith('offline_queue_')), isFalse);
    expect(await SecureStore.read('auth_token'), isNull);
    await shot(t, 'u4-after-signout');

    // plain sign-out confirmation when nothing is waiting
    await typeIn(t, 'Email, phone or username', info['engineer']);
    await typeIn(t, 'Password', 'NewPass#456');
    await tapText(t, 'Sign in', settleMs: 3000);
    await tapText(t, 'Profile');
    await tapText(t, 'Sign out');
    expect(find.text('Sign out?'), findsOneWidget);
    await shot(t, 'u4-plain-signout');
    await tapText(t, 'Cancel');
    expect(find.text('Profile'), findsWidgets);
    await tapText(t, 'Sign out');
    await tapText(t, 'Sign out', settleMs: 2000); // dialog button (last)
  });

  testWidgets('U7 forgot password (opaque id) then sign in with the new password; 429 shown in UI', (t) async {
    await setMode('ok');
    await control('/clearratelimits');
    await SecureStore.delete('auth_token');
    await SecureStore.delete('user_data');
    (await SharedPreferences.getInstance()).clear();
    app.main();
    await settle(t, 2000);
    // BUG-002 re-test: only set the server field (NO sign-in attempt), then use Forgot password.
    await tapText(t, 'Server settings', settleMs: 300);
    await typeIn(t, 'API server', proxyBase);
    await t.pump(const Duration(milliseconds: 300));
    await tapText(t, 'Forgot?');
    await typeIn(t, 'Email or phone', info['employee']);
    await tapText(t, 'Continue', settleMs: 2500);
    expect(find.textContaining('We sent a code'), findsOneWidget);
    expect(find.textContaining('******'), findsOneWidget, reason: 'masked phone shown');
    await shot(t, 'u7-otp-step');
    final otp = await latestOtp('9000000012');
    expect(otp, isNotNull);
    await typeIn(t, 'OTP', otp == '111111' ? '222222' : '111111');
    await typeIn(t, 'New password', 'ResetPass#789');
    await typeIn(t, 'Confirm new password', 'ResetPass#789');
    await tapText(t, 'Reset password', settleMs: 2000);
    expect(find.text('Password updated'), findsNothing, reason: 'wrong code must not reset');
    await shot(t, 'u7-wrong-code');
    await typeIn(t, 'OTP', otp!);
    await tapText(t, 'Reset password', settleMs: 2500);
    expect(find.text('Password updated'), findsOneWidget);
    await tapText(t, 'Back to sign in');
    await typeIn(t, 'Email, phone or username', info['employee']);
    await typeIn(t, 'Password', 'ResetPass#789');
    await tapText(t, 'Sign in', settleMs: 3000);
    expect(find.text('Sign in'), findsNothing, reason: 'signed in with the reset password');

    // 429 message in the UI: exhaust the login limiter through the API, then try the UI
    final api = ApiClient()..baseUrl = proxyBase;
    for (var i = 0; i < 15; i++) {
      try {
        await api.request('POST', '/api/auth/login', body: {'identifier': 'adminA@qa.test', 'password': 'bad$i'});
      } catch (_) {}
    }
  });

  testWidgets('U8 429 message on the login screen', (t) async {
    await setMode('ok');
    await SecureStore.delete('auth_token');
    await SecureStore.delete('user_data');
    (await SharedPreferences.getInstance()).clear();
    final api = ApiClient()..baseUrl = proxyBase;
    for (var i = 0; i < 15; i++) {
      try {
        await api.request('POST', '/api/auth/login', body: {'identifier': 'adminA@qa.test', 'password': 'bad$i'});
      } catch (_) {}
    }
    app.main();
    await settle(t, 2000);
    await tapText(t, 'Server settings', settleMs: 300);
    await typeIn(t, 'API server', proxyBase);
    await typeIn(t, 'Email, phone or username', 'adminA@qa.test');
    await typeIn(t, 'Password', 'bad-again');
    await tapText(t, 'Sign in', settleMs: 2000);
    expect(find.textContaining('Too many'), findsOneWidget);
    await shot(t, 'u8-429');
    await control('/clearratelimits');
  });
}

class AppSession0 {
  Future<bool> canLogin(String id, String pw) async {
    final api = ApiClient()..baseUrl = proxyBase;
    try {
      await api.request('POST', '/api/auth/login', body: {'identifier': id, 'password': pw});
      return true;
    } catch (_) {
      return false;
    }
  }
}

