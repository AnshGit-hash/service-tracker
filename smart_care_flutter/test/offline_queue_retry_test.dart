import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/offline_queue.dart';
import 'package:smart_care_flutter/core/session.dart';

/// Retry / permanent-failure / backoff / duplicate behaviour of the offline queue,
/// against a real local HTTP server whose answers each test scripts.
class _Reply {
  _Reply(this.status, this.body, {this.contentType = 'application/json', this.headers = const {}});
  final int status;
  final String body;
  final String contentType;
  final Map<String, String> headers;
}

void main() {
  late HttpServer server;
  late AppSession session;
  late OfflineQueue queue;
  late DateTime now;

  final received = <String>[];
  final idemKeys = <String>[];
  final replies = <String, List<_Reply>>{};
  final holds = <String, Completer<void>>{};

  _Reply ok() => _Reply(200, '{"ok":true}');
  _Reply json(int status, String error, {Map<String, String> headers = const {}}) => _Reply(status, jsonEncode({'error': error}), headers: headers);

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    received.clear();
    idemKeys.clear();
    replies.clear();
    holds.clear();
    now = DateTime(2026, 10, 9, 12);
    server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    server.listen((req) async {
      await utf8.decodeStream(req);
      received.add('${req.method} ${req.uri.path}');
      final k = req.headers.value('idempotency-key');
      if (k != null) idemKeys.add(k);
      if (holds[req.uri.path] != null) await holds[req.uri.path]!.future;
      final list = replies[req.uri.path];
      final r = (list == null || list.isEmpty) ? ok() : (list.length > 1 ? list.removeAt(0) : list.first);
      req.response.statusCode = r.status;
      req.response.headers.set('content-type', r.contentType);
      r.headers.forEach(req.response.headers.set);
      req.response.write(r.body);
      await req.response.close();
    });
    session = AppSession()
      ..api.baseUrl = 'http://127.0.0.1:${server.port}'
      ..user = UserSession(id: 'eng1', name: 'Engineer', role: 'engineer');
    queue = session.queue..clock = () => now;
    await queue.load('eng1');
  });

  tearDown(() async {
    queue.reset();
    await server.close(force: true);
  });

  Future<QueueResult> step(String job, String next) => queue.perform(
        label: 'Ticket $job · $next',
        method: 'POST',
        path: '/api/on-site/requests/$job/status',
        body: {'status': next},
        key: job,
      );
  String path(String job) => '/api/on-site/requests/$job/status';

  group('queueBackoff', () {
    test('doubles from 30 s and is capped', () {
      expect(queueBackoff(1), const Duration(seconds: 30));
      expect(queueBackoff(2), const Duration(minutes: 1));
      expect(queueBackoff(3), const Duration(minutes: 2));
      expect(queueBackoff(6), const Duration(minutes: 15));
      expect(queueBackoff(50), const Duration(minutes: 15));
    });
    test('a longer Retry-After wins, but is itself bounded to an hour', () {
      expect(queueBackoff(1, retryAfterSeconds: 300), const Duration(minutes: 5));
      expect(queueBackoff(5, retryAfterSeconds: 10), const Duration(minutes: 8));
      expect(queueBackoff(1, retryAfterSeconds: 999999), const Duration(hours: 1));
    });
  });

  test('isAlreadyInRequestedState only matches a no-op transition', () {
    expect(isAlreadyInRequestedState('Invalid status transition from on_hold to on_hold.'), isTrue);
    expect(isAlreadyInRequestedState('Invalid status transition from on_hold to closed.'), isFalse);
    expect(isAlreadyInRequestedState('This request is already completed.'), isFalse);
  });

  group('retryable answers keep the step queued', () {
    test('a 503 on the first try queues the step (it is not rejected)', () async {
      replies[path('j1')] = [json(503, 'down')];
      final r = await step('j1', 'on_hold');
      expect(r.outcome, QueueOutcome.queued);
      expect(queue.items.single.attempts, 1);
      expect(queue.items.single.nextAttemptAt, now.add(const Duration(seconds: 30)));
    });

    test('an HTML 502 from a proxy during replay is retried, never marked failed', () async {
      replies[path('j1')] = [_Reply(502, '<html>Bad gateway</html>', contentType: 'text/html')];
      await queue.perform(label: 'x', method: 'POST', path: path('j1'), body: {'status': 'on_hold'}, key: 'j1');
      expect(queue.pendingCount, 1);
      now = now.add(const Duration(minutes: 1));
      await queue.sync();
      expect(queue.pendingCount, 1);
      expect(queue.failedCount, 0);
      expect(queue.items.single.attempts, 2);
      expect(queue.items.single.error, isNot(contains('<html')));
    });

    test('backoff grows and the step is not retried before its time', () async {
      replies[path('j1')] = [json(503, 'down')];
      await step('j1', 'on_hold'); // attempt 1 -> wait 30 s
      final hits = received.length;

      await queue.sync(); // too early
      expect(received.length, hits, reason: 'still backing off');

      now = now.add(const Duration(seconds: 31));
      await queue.sync(); // attempt 2 -> wait 60 s
      expect(received.length, hits + 1);
      expect(queue.items.single.attempts, 2);
      expect(queue.items.single.nextAttemptAt, now.add(const Duration(minutes: 1)));

      await queue.sync(force: true); // "Sync now" ignores the timer
      expect(received.length, hits + 2);
    });

    test('it goes through once the server recovers', () async {
      replies[path('j1')] = [json(503, 'down'), ok()];
      await step('j1', 'on_hold');
      now = now.add(const Duration(minutes: 1));
      await queue.sync();
      expect(queue.count, 0);
    });

    test('a 429 honours Retry-After', () async {
      replies[path('j1')] = [json(429, 'Too many attempts.', headers: {'retry-after': '600'})];
      await step('j1', 'on_hold');
      expect(queue.items.single.nextAttemptAt, now.add(const Duration(minutes: 10)));
      now = now.add(const Duration(minutes: 5));
      final hits = received.length;
      await queue.sync();
      expect(received.length, hits, reason: 'must wait the full ten minutes');
      expect(queue.failedCount, 0);
    });

    test('after too many server failures the step stops retrying and shows as failed', () async {
      replies[path('j1')] = [json(500, 'boom')];
      await step('j1', 'on_hold');
      for (var i = 0; i < OfflineQueue.maxServerAttempts + 2; i++) {
        now = now.add(const Duration(hours: 1));
        await queue.sync();
      }
      expect(queue.failedCount, 1);
      expect(queue.items.single.error, contains('gave up'));
    });
  });

  group('permanent failures', () {
    test('a 4xx on replay goes to the failed list with the server message', () async {
      await queue.perform(label: 'x', method: 'POST', path: path('bad'), body: {'status': 'closed'}, key: 'bad');
      // first try succeeded above, so queue it deliberately via a 503, then flip to a 409
      replies[path('bad')] = [json(503, 'down'), json(409, 'Request is already closed.')];
      await step('bad', 'on_hold');
      now = now.add(const Duration(minutes: 1));
      await queue.sync();
      expect(queue.failedCount, 1);
      expect(queue.items.single.error, 'Request is already closed.');
    });

    test('a retrying step on one job does not block other jobs; a failed one does not block later steps', () async {
      replies[path('slow')] = [json(503, 'down')];
      replies[path('bad')] = [json(503, 'down'), json(400, 'Not assigned to you.')];
      await step('slow', 'on_hold');
      await step('bad', 'on_hold');
      replies[path('bad')] = [json(400, 'Not assigned to you.')];
      // a later step on a third job, queued behind them (offline when created)
      queue.items; // no-op
      await queue.perform(label: 'later', method: 'POST', path: path('later'), body: {'status': 'on_hold'}, key: 'later'); // sent directly
      now = now.add(const Duration(minutes: 1));
      received.clear();
      await queue.sync();
      expect(queue.items.where((a) => a.key == 'bad').single.state, QueuedState.failed);
      expect(queue.items.where((a) => a.key == 'slow').single.state, QueuedState.pending);
      expect(received, containsAll(['POST ${path('slow')}', 'POST ${path('bad')}']));
    });

    test('steps behind a retrying step on the SAME job wait for it (order is kept)', () async {
      replies[path('j1')] = [json(503, 'down')];
      await step('j1', 'on_hold'); // queued, backing off
      final r = await step('j1', 'work_in_progress'); // must queue behind
      expect(r.outcome, QueueOutcome.queued);
      received.clear();
      now = now.add(const Duration(minutes: 1));
      replies[path('j1')] = [json(503, 'still down')];
      await queue.sync();
      expect(received, ['POST ${path('j1')}'], reason: 'only the first step is tried; the second is held back');
    });

    test('a failed step does not stop new steps on the same job from being sent directly', () async {
      replies[path('j1')] = [json(503, 'down'), json(400, 'nope')];
      await step('j1', 'on_hold');
      now = now.add(const Duration(minutes: 1));
      await queue.sync();
      expect(queue.failedCount, 1);
      replies[path('j1')] = [ok()];
      final r = await step('j1', 'work_in_progress');
      expect(r.outcome, QueueOutcome.sent);
    });

    test('retry() on a failed step resets its attempts and tries again at once', () async {
      replies[path('j1')] = [json(503, 'down'), json(400, 'nope')];
      await step('j1', 'on_hold');
      now = now.add(const Duration(minutes: 1));
      await queue.sync();
      replies[path('j1')] = [ok()];
      await queue.retry(queue.items.single.id);
      expect(queue.count, 0);
    });
  });

  group('duplicates', () {
    test('the same idempotency key is sent on the first attempt and every replay', () async {
      replies[path('j1')] = [json(503, 'down'), ok()];
      await step('j1', 'on_hold');
      now = now.add(const Duration(minutes: 1));
      await queue.sync();
      expect(idemKeys, hasLength(2));
      expect(idemKeys.toSet(), hasLength(1));
      expect(idemKeys.first, isNotEmpty);
    });

    test('a replay the server calls a no-op transition (it already landed) counts as done', () async {
      replies[path('j1')] = [json(503, 'down'), json(400, 'Invalid status transition from on_hold to on_hold.')];
      await step('j1', 'on_hold');
      now = now.add(const Duration(minutes: 1));
      await queue.sync();
      expect(queue.count, 0, reason: 'no failed entry, no stuck step');
    });

    test('the same no-op answer on a direct send is reported as sent', () async {
      replies[path('j1')] = [json(400, 'Invalid status transition from on_hold to on_hold.')];
      final r = await step('j1', 'on_hold');
      expect(r.outcome, QueueOutcome.sent);
    });

    test('a genuine 4xx on a direct send is still shown to the user, not queued', () async {
      replies[path('j1')] = [json(400, 'This request is already completed.')];
      final r = await step('j1', 'on_hold');
      expect(r.outcome, QueueOutcome.rejected);
      expect(r.message, 'This request is already completed.');
      expect(queue.count, 0);
    });
  });

  group('direct actions on a job with queued steps', () {
    test('a direct write waits for the queued steps and they are sent first, in order', () async {
      replies[path('j1')] = [json(503, 'down'), ok()];
      await step('j1', 'on_hold');
      replies['/api/on-site/requests/j1/close'] = [ok()];
      received.clear();

      await session.api.request('POST', '/api/on-site/requests/j1/close', body: {});

      expect(received, ['POST ${path('j1')}', 'POST /api/on-site/requests/j1/close']);
      expect(queue.pendingCount, 0);
    });

    test('if the queued steps cannot be sent, the direct write is not sent and says why', () async {
      replies[path('j1')] = [json(503, 'down')];
      await step('j1', 'on_hold');
      received.clear();

      await expectLater(
        session.api.request('POST', '/api/on-site/requests/j1/close', body: {}),
        throwsA(predicate((e) => e.toString().contains("offline changes that haven't been sent"))),
      );
      expect(received.where((r) => r.contains('/close')), isEmpty);
    });

    test('actions on other jobs, and reads, are not held up', () async {
      replies[path('j1')] = [json(503, 'down')];
      await step('j1', 'on_hold');
      received.clear();
      await session.api.request('POST', '/api/on-site/requests/other/close', body: {});
      await session.api.request('GET', '/api/on-site/requests/j1');
      expect(received, ['POST /api/on-site/requests/other/close', 'GET /api/on-site/requests/j1']);
    });
  });

  group('sign-out', () {
    test('an explicit sign-out deletes the stored queue; an expired session keeps it', () async {
      replies[path('j1')] = [json(503, 'down')];
      await step('j1', 'on_hold');
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getKeys().any((k) => k.startsWith('offline_queue_')), isTrue);

      await session.logout(wipeQueue: false);
      expect(prefs.getKeys().any((k) => k.startsWith('offline_queue_')), isTrue, reason: 'expiry must not destroy unsent work');

      await session.logout();
      expect(prefs.getKeys().any((k) => k.startsWith('offline_queue_')), isFalse);
    });

    test('a retry that comes back with a dead token stops the pass and keeps the work', () async {
      session.api.token = 'tok';
      replies[path('j1')] = [json(503, 'down'), json(401, 'Invalid or expired token.')];
      await step('j1', 'on_hold');
      now = now.add(const Duration(minutes: 1));
      await queue.sync();
      await Future<void>.delayed(const Duration(milliseconds: 50)); // logout finishes asynchronously
      expect(session.user, isNull, reason: 'signed out because the token is dead');
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getKeys().any((k) => k.startsWith('offline_queue_')), isTrue, reason: 'the unsent step is kept for the next sign-in');
    });
  });

  group('batch 2 follow-ups', () {
    test('the queue is saved after EACH step lands, so a kill mid-sync cannot replay it', () async {
      replies[path('a')] = [json(503, 'down')];
      replies[path('b')] = [json(503, 'down')];
      await step('a', 'on_hold');
      await step('b', 'on_hold');
      replies.clear();
      holds[path('b')] = Completer<void>(); // the second request is still in flight
      now = now.add(const Duration(minutes: 1));
      final run = queue.sync();
      while (!received.contains('POST ${path('b')}') || received.where((r) => r == 'POST ${path('b')}').length < 2) {
        await Future<void>.delayed(const Duration(milliseconds: 10));
      }
      // simulate the app being killed right now: only what is on disk survives
      final fresh = OfflineQueue(session);
      await fresh.load('eng1');
      expect(fresh.items.map((a) => a.key), ['b'], reason: 'step a already landed and must not be replayed');
      fresh.reset();
      holds[path('b')]!.complete();
      await run;
      expect(queue.count, 0);
    });

    test('a different account signing in keeps the previous account\'s unsent queue under its own key', () async {
      replies[path('j1')] = [json(503, 'down')];
      await step('j1', 'on_hold');
      await session.saveSession('tok2', {'id': 'other', 'name': 'Other', 'role': 'engineer'});
      expect(queue.count, 0, reason: 'the new user sees only their own queue');
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.containsKey('offline_queue_eng1'), isTrue);
      final back = OfflineQueue(session);
      await back.load('eng1');
      expect(back.count, 1, reason: 'restored when they sign back in');
      back.reset();
    });

    test('a deactivated account is signed out and everything is wiped', () async {
      session.api.token = 'tok';
      replies[path('j1')] = [json(503, 'down')];
      await step('j1', 'on_hold');
      replies['/api/x'] = [json(403, 'Your account is inactive.')];
      await expectLater(session.api.request('GET', '/api/x'), throwsA(isA<ApiException>()));
      await Future<void>.delayed(const Duration(milliseconds: 50));
      expect(session.user, isNull);
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getKeys().any((k) => k.startsWith('offline_queue_')), isFalse);
      expect(session.toast.value?.message, contains('deactivated'));
    });

    test('sign-out notifies listeners at once with user already null (no half signed-out frame)', () async {
      session.api.token = 'tok';
      final seen = <bool>[];
      session.addListener(() => seen.add(session.user == null));
      final done = session.logout();
      expect(seen, [true], reason: 'notified synchronously, before any file cleanup is awaited');
      await done;
    });

    test('a step sent while the session is dead is kept, not lost', () async {
      session.api.token = 'tok';
      replies[path('j1')] = [json(401, 'Invalid or expired token.')];
      final r = await step('j1', 'on_hold');
      expect(r.outcome, QueueOutcome.queued);
    });
  });
}
