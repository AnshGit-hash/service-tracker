import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/helpers.dart';
import 'package:smart_care_flutter/core/offline_queue.dart';
import 'package:smart_care_flutter/core/secure_store.dart';
import 'package:smart_care_flutter/core/session.dart';

import 'qa_support.dart';

/// Re-test of the batch-2 follow-up fixes (B2-M1, M3, M4, timeout wording, BUG-004).
void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  late Map<String, dynamic> info;
  late List jobs;
  setUpAll(() async {
    await setMode('ok');
    await control('/clearratelimits');
    info = await jobsInfo();
    jobs = info['jobs'] as List;
  });
  setUp(() async => setMode('ok'));
  tearDownAll(() async => setMode('ok'));

  Future<AppSession> signIn(String who) async {
    final s = AppSession()..api.baseUrl = proxyBase;
    final res = await s.api.request('POST', '/api/auth/login', body: {'identifier': info[who], 'password': info['password']});
    final data = res.data as Map;
    await s.saveSession(data['token'] as String, Map<String, dynamic>.from(data['user'] as Map));
    return s;
  }

  Future<String> jobStatus(AppSession s, String id) async {
    final res = await s.api.request('GET', '/api/on-site/requests');
    return '${((res.data as List).firstWhere((e) => '${(e as Map)['_id']}' == id) as Map)['status']}';
  }

  testWidgets('R1 B2-M1: queue on disk is trimmed after every replayed step (kill mid-sync cannot replay applied steps)', (t) async {
    final s = await signIn('engineer');
    final q = s.queue;
    final a = jobs[0] as String, b = jobs[1] as String;
    await setMode('refuse');
    await q.perform(label: 'A', method: 'POST', path: '/api/on-site/requests/$a/status', body: {'status': 'on_hold', 'holdReason': 'first hold'}, key: a);
    await q.perform(label: 'B', method: 'POST', path: '/api/on-site/requests/$b/status', body: {'status': 'on_hold', 'holdReason': 'second hold'}, key: b);
    expect(q.count, 2);
    await clearLog();
    // A goes through, then the connection to B hangs: the app is "killed" while B is in flight.
    await control('/mode?m=ok&after=1');
    final sync = q.sync(force: true);
    await Future<void>.delayed(const Duration(seconds: 3));
    final prefs = await SharedPreferences.getInstance();
    await prefs.reload();
    final stored = jsonDecode(prefs.getString('offline_queue_${s.user!.id}')!) as List;
    // ignore: avoid_print
    print('QA mid-sync stored queue labels = ${stored.map((e) => e['label']).toList()}');
    expect(stored.map((e) => e['label']).toList(), ['B'], reason: 'A already landed, so a relaunch must not replay it');
    await sync; // B times out after 15 s
    await setMode('ok');
    expect(await jobStatus(s, a), 'on_hold');
    expect(q.items.single.error, kTimeoutMessage);
    await q.sync(force: true);
    expect(q.count, 0);
    await s.logout();
  }, timeout: const Timeout(Duration(minutes: 2)));

  testWidgets('R2 timeout message on a slow direct write says it may have been saved', (t) async {
    final s = await signIn('engineer');
    await setMode('hang');
    Object? err;
    try {
      await s.api.request('POST', '/api/on-site/requests/${jobs[2]}/status', body: {'status': 'on_hold', 'holdReason': 'slow write'}, timeout: const Duration(seconds: 3));
    } catch (e) {
      err = e;
    }
    expect(err, isA<TimeoutException>());
    // ignore: avoid_print
    print('QA timeout message = ${friendlyError(err!)}');
    expect(friendlyError(err), contains('may have been saved'));
    await s.logout();
  });

  testWidgets('R3 B2-M3: user B signing in keeps user A\'s queue, and A gets it back', (t) async {
    final a = await signIn('engineer');
    await setMode('refuse');
    await a.queue.perform(label: 'A-step', method: 'POST', path: '/api/on-site/requests/${jobs[3]}/status', body: {'status': 'on_hold', 'holdReason': 'a step'}, key: jobs[3] as String);
    expect(a.queue.count, 1);
    await setMode('ok');
    await a.logout(wipeQueue: false); // session expiry / involuntary
    final b = await signIn('employee');
    final prefs = await SharedPreferences.getInstance();
    expect(b.queue.count, 0, reason: 'B must not see or send A\'s steps');
    expect(prefs.getKeys().where((k) => k.startsWith('offline_queue_')).length, 1, reason: 'A\'s queue still on disk');
    await b.logout(wipeQueue: false);
    final a2 = await signIn('engineer');
    expect(a2.queue.count, 1);
    expect(a2.queue.items.single.label, 'A-step');
    await a2.queue.sync(force: true);
    expect(a2.queue.count, 0);
    await a2.logout();
  });

  testWidgets('R4 B2-M4: deactivated account -> 403 "Your account is inactive" signs out and wipes', (t) async {
    final s = await signIn('engineer');
    await setMode('refuse');
    await s.queue.perform(label: 'will be wiped', method: 'POST', path: '/api/on-site/requests/${jobs[4]}/status', body: {'status': 'on_hold', 'holdReason': 'inactive'}, key: jobs[4] as String);
    await setMode('ok');
    await control('/deactivate?email=${info['engineer']}');
    ApiException? err;
    try {
      await s.api.request('GET', '/api/notifications');
    } on ApiException catch (e) {
      err = e;
    }
    await Future<void>.delayed(const Duration(milliseconds: 500));
    // ignore: avoid_print
    print('QA inactive -> ${err?.statusCode} "${err?.message}" accountInactive=${err?.accountInactive}');
    expect(err?.accountInactive, isTrue);
    expect(s.signedIn, isFalse);
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getKeys().any((k) => k.startsWith('offline_queue_')), isFalse);
    expect(await SecureStore.read('auth_token'), isNull);
    await control('/activate?email=${info['engineer']}');
  });

  testWidgets('R5 BUG-004: phone normalisation matches the server', (t) async {
    for (final same in ['+91 90000 00011', '09000000011', '91-9000000011', '9000000011']) {
      expect(normalizePhone(same), normalizePhone('9000000011'), reason: same);
    }
    expect(normalizePhone('9000000012'), isNot(normalizePhone('9000000011')));
  });
}
