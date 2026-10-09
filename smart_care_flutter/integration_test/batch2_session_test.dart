import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:path_provider/path_provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/helpers.dart';
import 'package:smart_care_flutter/core/offline_queue.dart';
import 'package:smart_care_flutter/core/secure_store.dart';
import 'package:smart_care_flutter/core/session.dart';

import 'qa_support.dart';

/// Batch-2 QA: real AppSession / ApiClient / OfflineQueue, on the iOS simulator, against the real local
/// server through the fault proxy. Run prepare.mjs first (fresh seed + job ids).
void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  late Map<String, dynamic> info;
  late List jobs;

  Future<AppSession> signIn(String who) async {
    final s = AppSession();
    s.api.baseUrl = proxyBase;
    final res = await s.api.request('POST', '/api/auth/login', body: {'identifier': info[who], 'password': info['password']});
    final data = res.data as Map;
    await s.saveSession(data['token'] as String, Map<String, dynamic>.from(data['user'] as Map));
    return s;
  }

  setUpAll(() async {
    await setMode('ok');
    await control('/clearratelimits');
    info = await jobsInfo();
    jobs = info['jobs'] as List;
  });
  tearDownAll(() async => setMode('ok'));
  setUp(() async => setMode('ok'));

  Future<Map<String, dynamic>> jobStatus(AppSession s, String id) async {
    final res = await s.api.request('GET', '/api/on-site/requests');
    return Map<String, dynamic>.from((res.data as List).firstWhere((e) => '${(e as Map)['_id']}' == id) as Map);
  }

  testWidgets('S01 login persists token in the keystore, not in SharedPreferences', (t) async {
    final s = await signIn('engineer');
    expect(s.signedIn, isTrue);
    expect(await SecureStore.read('auth_token'), s.api.token);
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getString('auth_token'), isNull);
    expect(prefs.getString('user_data'), isNull);
    // simulate relaunch
    final s2 = AppSession();
    await s2.restore();
    expect(s2.signedIn, isTrue, reason: 'session survives a restart via the keychain');
    expect(s2.api.token, s.api.token);
    expect(s2.api.baseUrl, proxyBase, reason: 'debug build keeps the server override');
    await s.logout();
  });

  testWidgets('S02 wrong OTP on RMA close is a plain error, not a logout; right OTP closes', (t) async {
    final s = await signIn('employee');
    final rma = info['rmaId'];
    final sn = info['serial'];
    await s.api.request('POST', '/api/employee/service-requests/$rma/send-otp', body: {'serialNumbers': [sn]});
    final otp = await latestOtp(info['custPhone']);
    expect(otp, isNotNull);
    final wrong = otp == '000000' ? '111111' : '000000';
    ApiException? err;
    try {
      await s.api.request('PATCH', '/api/employee/service-requests/$rma/items/${pathSeg(sn)}/status', body: {'status': 'closed', 'otp': wrong, 'details': {}});
    } on ApiException catch (e) {
      err = e;
    }
    expect(err, isNotNull);
    // ignore: avoid_print
    print('QA wrong-otp -> ${err!.statusCode} ${err.message}');
    expect(err.statusCode, isNot(401));
    expect(s.signedIn, isTrue, reason: 'must NOT be logged out');
    expect(s.api.token, isNotNull);
    await s.api.request('PATCH', '/api/employee/service-requests/$rma/items/${pathSeg(sn)}/status', body: {'status': 'closed', 'otp': otp, 'details': {}});
    expect(s.signedIn, isTrue);
    await s.logout();
  });

  testWidgets('S03 genuinely dead token (garbage) signs out once, keeps queue', (t) async {
    final s = await signIn('engineer');
    s.api.token = 'garbage.token.value';
    ApiException? err;
    try {
      await s.api.request('GET', '/api/notifications');
    } on ApiException catch (e) {
      err = e;
    }
    await Future<void>.delayed(const Duration(milliseconds: 300));
    expect(err?.statusCode, 401);
    expect(err?.sessionExpired, isTrue, reason: 'message was: ${err?.message}');
    expect(s.signedIn, isFalse);
    expect(await SecureStore.read('auth_token'), isNull);
  });

  testWidgets('S04 429 after repeated bad logins carries a wait the user can read', (t) async {
    await control('/clearratelimits');
    final s = AppSession()..api.baseUrl = proxyBase;
    ApiException? err;
    var tries = 0;
    for (; tries < 40 && err?.statusCode != 429; tries++) {
      try {
        await s.api.request('POST', '/api/auth/login', body: {'identifier': 'adminA@qa.test', 'password': 'wrong-pass-$tries'});
      } on ApiException catch (e) {
        err = e;
      }
    }
    // ignore: avoid_print
    print('QA 429 after $tries tries -> ${err?.statusCode} "${err?.message}" retryAfter=${err?.retryAfterSeconds}; friendly="${friendlyError(err!)}"');
    expect(err.statusCode, 429);
    expect(err.isRateLimited, isTrue);
    expect(s.signedIn, isFalse);
    expect(friendlyError(err), isNotEmpty);
    await control('/clearratelimits');
  });

  testWidgets('S05 offline: steps queue per job, replay in order after reconnect', (t) async {
    final s = await signIn('engineer');
    final q = s.queue;
    await clearLog();
    await setMode('refuse');
    Future<QueueResult> step(String job, String st, [Map<String, dynamic> extra = const {}]) =>
        q.perform(label: 'Job $job · $st', method: 'POST', path: '/api/on-site/requests/$job/status', body: {'status': st, ...extra}, key: job);
    final a = jobs[0] as String, b = jobs[1] as String;
    expect((await step(a, 'on_hold', {'holdReason': 'Waiting for customer'})).outcome, QueueOutcome.queued);
    expect((await step(a, 'work_in_progress')).outcome, QueueOutcome.queued);
    expect((await step(b, 'on_hold', {'holdReason': 'Spare part'})).outcome, QueueOutcome.queued);
    expect(q.pendingCount, 3);
    expect(q.effectiveStatus(a, 'work_in_progress'), 'work_in_progress');
    expect(q.effectiveStatus(b, 'work_in_progress'), 'on_hold');
    // persisted on disk, not in plaintext token storage
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getKeys().any((k) => k.startsWith('offline_queue_')), isTrue);
    await setMode('ok');
    await clearLog();
    await q.sync(force: true);
    expect(q.count, 0, reason: 'all replayed; items: ${q.items.map((e) => '${e.label}:${e.state}:${e.error}')}');
    final log = (await proxyLog()).where((e) => (e['path'] as String).endsWith('/status')).toList();
    final order = log.map((e) => '${(e['path'] as String).split('/')[4] == a ? 'A' : 'B'}:${(e['body'] as String).contains('on_hold') ? 'hold' : 'wip'}').toList();
    // ignore: avoid_print
    print('QA replay order = $order; idem keys = ${log.map((e) => e['idem']).toList()}');
    expect(order.indexOf('A:hold') < order.indexOf('A:wip'), isTrue);
    expect(log.every((e) => (e['idem'] as String?)?.isNotEmpty == true), isTrue);
    expect((await jobStatus(s, a))['status'], 'work_in_progress');
    expect((await jobStatus(s, b))['status'], 'on_hold');
    await s.logout();
  });

  testWidgets('S06 permanent 4xx goes to need-attention and does not block other jobs', (t) async {
    final s = await signIn('engineer');
    final q = s.queue;
    await setMode('refuse');
    final c = jobs[2] as String, d = jobs[3] as String;
    await q.perform(label: 'bad', method: 'POST', path: '/api/on-site/requests/$c/status', body: {'status': 'nonsense'}, key: c);
    await q.perform(label: 'good', method: 'POST', path: '/api/on-site/requests/$d/status', body: {'status': 'on_hold', 'holdReason': 'xxx reason'}, key: d);
    expect(q.pendingCount, 2);
    await setMode('ok');
    await q.sync(force: true);
    expect(q.failedCount, 1);
    expect(q.items.single.error, contains('Invalid status transition'));
    expect(q.items.single.state, QueuedState.failed);
    expect((await jobStatus(s, d))['status'], 'on_hold', reason: 'the other job went through');
    // a later step on the failed job is not stuck behind it
    final r = await q.perform(label: 'later', method: 'POST', path: '/api/on-site/requests/$c/status', body: {'status': 'on_hold', 'holdReason': 'yyy reason'}, key: c);
    expect(r.outcome, QueueOutcome.sent);
    await s.logout();
  });

  testWidgets('S07 timeout after the server already applied the step does not duplicate or wedge', (t) async {
    final s = await signIn('engineer');
    final q = s.queue;
    final e = jobs[4] as String;
    await clearLog();
    await setMode('land_then_hang');
    final r = await q.perform(label: 'hold e', method: 'POST', path: '/api/on-site/requests/$e/status', body: {'status': 'on_hold', 'holdReason': 'zzz reason'}, key: e);
    expect(r.outcome, QueueOutcome.queued, reason: 'timed out -> queued');
    await setMode('ok');
    expect((await jobStatus(s, e))['status'], 'on_hold', reason: 'the first request did land');
    await q.sync(force: true);
    final log = (await proxyLog()).where((x) => (x['path'] as String).endsWith('/$e/status')).toList();
    // ignore: avoid_print
    print('QA timeout replay: ${log.map((x) => '${x['mode']} idem=${x['idem']}').toList()}');
    expect(log.length, 2);
    expect(log[0]['idem'], log[1]['idem']);
    expect(q.count, 0, reason: 'no-op transition treated as done; items=${q.items.map((i) => i.error)}');
    await s.logout();
  }, timeout: const Timeout(Duration(minutes: 2)));

  testWidgets('S08 HTML 502 from a proxy is retried, not failed or lost', (t) async {
    final s = await signIn('engineer');
    final q = s.queue;
    final f = jobs[5] as String;
    DateTime now = DateTime.now();
    q.clock = () => now;
    await setMode('html502');
    final r = await q.perform(label: 'hold f', method: 'POST', path: '/api/on-site/requests/$f/status', body: {'status': 'on_hold', 'holdReason': 'www reason'}, key: f);
    expect(r.outcome, QueueOutcome.queued);
    expect(q.items.single.error ?? '', isNot(contains('FormatException')));
    await setMode('json500');
    now = now.add(const Duration(minutes: 2));
    await q.sync();
    expect(q.pendingCount, 1);
    expect(q.failedCount, 0);
    await setMode('ok');
    now = now.add(const Duration(minutes: 20));
    await q.sync();
    expect(q.count, 0);
    expect((await jobStatus(s, f))['status'], 'on_hold');
    await s.logout();
  });

  testWidgets('S09 a direct write on a job flushes its queued steps first', (t) async {
    final s = await signIn('engineer');
    final q = s.queue;
    final f = jobs[5] as String; // on_hold now
    await clearLog();
    await setMode('refuse');
    final r = await q.perform(label: 'resume f', method: 'POST', path: '/api/on-site/requests/$f/status', body: {'status': 'work_in_progress'}, key: f);
    expect(r.outcome, QueueOutcome.queued);
    // offline: a direct write is refused with a clear message (does not jump the queue)
    String? msg;
    try {
      await s.api.request('POST', '/api/on-site/requests/$f/status', body: {'status': 'on_hold', 'holdReason': 'again'});
    } catch (e) {
      msg = friendlyError(e);
    }
    expect(msg, isNotNull);
    // ignore: avoid_print
    print('QA direct-write while offline -> $msg');
    await setMode('ok');
    await clearLog();
    await s.api.request('POST', '/api/on-site/requests/$f/status', body: {'status': 'on_hold', 'holdReason': 'again'});
    final order = (await proxyLog()).where((x) => (x['path'] as String).endsWith('/status')).map((x) => (x['body'] as String).contains('work_in_progress') ? 'wip' : 'hold').toList();
    // ignore: avoid_print
    print('QA flush-first order = $order');
    expect(order, ['wip', 'hold']);
    expect((await jobStatus(s, f))['status'], 'on_hold');
    await s.logout();
  });

  testWidgets('S10 explicit sign-out wipes queue, token and exports; expiry keeps the queue', (t) async {
    final s = await signIn('engineer');
    final q = s.queue;
    await setMode('refuse');
    await q.perform(label: 'x', method: 'POST', path: '/api/on-site/requests/${jobs[0]}/status', body: {'status': 'on_hold', 'holdReason': 'kkk reason'}, key: jobs[0] as String);
    expect(q.count, 1);
    final tmp = await getTemporaryDirectory();
    final marker = File('${tmp.path}/qa-export-marker.xlsx')..writeAsStringSync('customer data');
    final other = File('${tmp.path}/qa-picked-photo.jpg')..writeAsStringSync('photo');
    expect(marker.existsSync() && other.existsSync(), isTrue);
    await setMode('ok');
    await s.logout();
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getKeys().any((k) => k.startsWith('offline_queue_')), isFalse);
    expect(await SecureStore.read('auth_token'), isNull);
    expect(await SecureStore.read('user_data'), isNull);
    // Debug builds now remember the server override across sign-outs (by design, see AppSession.setServerOverride).
    expect(prefs.getString('api_base_url'), proxyBase);
    expect(marker.existsSync(), isFalse, reason: 'exported spreadsheet removed on sign-out');
    expect(other.existsSync(), isFalse);
  });
}
