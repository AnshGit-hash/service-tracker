import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/offline_queue.dart';
import 'package:smart_care_flutter/core/session.dart';

/// Exercises the offline queue against a real local HTTP server. "Offline" is a
/// base URL nothing is listening on, so the failure is a genuine socket error.
void main() {
  late HttpServer server;
  late String onlineUrl;
  late String offlineUrl;
  late AppSession session;
  late OfflineQueue queue;

  /// Requests the server received, in order: "POST /path {body}".
  final received = <String>[];
  final statusFor = <String, int>{};

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    received.clear();
    statusFor.clear();
    server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    server.listen((req) async {
      final body = await utf8.decodeStream(req);
      received.add('${req.method} ${req.uri.path} $body');
      final status = statusFor[req.uri.path] ?? 200;
      req.response.statusCode = status;
      req.response.headers.contentType = ContentType.json;
      req.response.write(jsonEncode(status == 200 ? {'ok': true} : {'error': 'nope $status'}));
      await req.response.close();
    });
    onlineUrl = 'http://127.0.0.1:${server.port}';
    // A port that was just free and now has no listener: connection refused.
    final probe = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    offlineUrl = 'http://127.0.0.1:${probe.port}';
    await probe.close(force: true);

    session = AppSession()
      ..api.baseUrl = onlineUrl
      ..user = UserSession(id: 'eng1', name: 'Engineer', role: 'engineer');
    queue = session.queue;
    await queue.load('eng1');
  });

  tearDown(() async {
    queue.reset();
    await server.close(force: true);
  });

  Future<QueueResult> status(String job, String next) => queue.perform(
        label: 'Ticket $job · $next',
        method: 'POST',
        path: '/api/on-site/requests/$job/status',
        body: {'status': next},
        key: job,
      );

  test('online: the action is sent straight away and nothing is queued', () async {
    final r = await status('j1', 'engineer_en_route');
    expect(r.outcome, QueueOutcome.sent);
    expect(queue.count, 0);
    expect(received, ['POST /api/on-site/requests/j1/status {"status":"engineer_en_route"}']);
  });

  test('offline: the action is queued instead of failing', () async {
    session.api.baseUrl = offlineUrl;
    final r = await status('j1', 'engineer_en_route');
    expect(r.outcome, QueueOutcome.queued);
    expect(r.ok, isTrue);
    expect(queue.pendingCount, 1);
    expect(queue.effectiveStatus('j1', 'assigned'), 'engineer_en_route', reason: 'UI shows where the job will be');
    expect(received, isEmpty);
  });

  test('a server error reply is shown to the user, never queued', () async {
    statusFor['/api/on-site/requests/j1/status'] = 400;
    final r = await status('j1', 'closed');
    expect(r.outcome, QueueOutcome.rejected);
    expect(r.message, 'nope 400');
    expect(queue.count, 0);
  });

  test('queued actions survive an app restart', () async {
    session.api.baseUrl = offlineUrl;
    await status('j1', 'engineer_en_route');
    await status('j1', 'work_in_progress');

    final fresh = OfflineQueue(session);
    await fresh.load('eng1');

    expect(fresh.items.map((a) => (a.body as Map)['status']), ['engineer_en_route', 'work_in_progress']);
    fresh.reset();
  });

  test('replays in order once back online, then the queue is empty', () async {
    session.api.baseUrl = offlineUrl;
    await status('j1', 'engineer_en_route');
    await status('j1', 'work_in_progress');
    await status('j2', 'engineer_en_route');
    expect(queue.pendingCount, 3);

    session.api.baseUrl = onlineUrl;
    final tickBefore = queue.syncedTick;
    await queue.sync();

    expect(queue.count, 0);
    expect(received, [
      'POST /api/on-site/requests/j1/status {"status":"engineer_en_route"}',
      'POST /api/on-site/requests/j1/status {"status":"work_in_progress"}',
      'POST /api/on-site/requests/j2/status {"status":"engineer_en_route"}',
    ]);
    expect(queue.syncedTick, tickBefore + 1, reason: 'screens are told to refresh');
  });

  test('a new action on a record with waiting steps queues behind them, even if online again', () async {
    session.api.baseUrl = offlineUrl;
    await status('j1', 'engineer_en_route');
    session.api.baseUrl = onlineUrl; // signal is back but the queue hasn't flushed yet

    final r = await status('j1', 'work_in_progress');

    expect(r.outcome, QueueOutcome.queued, reason: 'sending it directly would jump the queue');
    expect(received, isEmpty);
    await queue.sync();
    expect(received.length, 2);
    expect(received.first, contains('engineer_en_route'));
  });

  test('still offline during sync: everything stays pending', () async {
    session.api.baseUrl = offlineUrl;
    await status('j1', 'engineer_en_route');

    await queue.sync();

    expect(queue.pendingCount, 1);
    expect(queue.failedCount, 0);
  });

  test('a 4xx on replay marks just that action failed and carries on with the rest', () async {
    session.api.baseUrl = offlineUrl;
    await status('bad', 'closed');
    await status('good', 'engineer_en_route');
    session.api.baseUrl = onlineUrl;
    statusFor['/api/on-site/requests/bad/status'] = 409;

    await queue.sync();

    expect(queue.failedCount, 1);
    expect(queue.items.single.error, 'nope 409');
    expect(received.any((r) => r.contains('/good/status')), isTrue, reason: 'one stale step must not wedge the queue');
    expect(queue.pendingCount, 0);
  });

  test('a 5xx on replay leaves the action pending to try again later', () async {
    session.api.baseUrl = offlineUrl;
    await status('j1', 'engineer_en_route');
    session.api.baseUrl = onlineUrl;
    statusFor['/api/on-site/requests/j1/status'] = 503;

    await queue.sync();

    expect(queue.pendingCount, 1);
    expect(queue.failedCount, 0);
  });

  test('retry re-sends a failed action; discard drops it', () async {
    session.api.baseUrl = offlineUrl;
    await status('j1', 'closed');
    session.api.baseUrl = onlineUrl;
    statusFor['/api/on-site/requests/j1/status'] = 400;
    await queue.sync();
    expect(queue.failedCount, 1);

    statusFor.clear();
    await queue.retry(queue.items.single.id);
    expect(queue.count, 0);

    session.api.baseUrl = offlineUrl;
    await status('j9', 'closed');
    await queue.discard(queue.items.single.id);
    expect(queue.count, 0);
  });

  test('each signed-in user has their own queue', () async {
    session.api.baseUrl = offlineUrl;
    await status('j1', 'engineer_en_route');

    final other = OfflineQueue(session);
    await other.load('someone-else');

    expect(other.count, 0);
    other.reset();
  });
}
