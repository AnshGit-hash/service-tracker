import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:smart_care_flutter/core/alerts.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/session.dart';

/// The alerts store mirrors the server's per-user inbox. These tests run it
/// against a real local HTTP server that behaves like /api/notifications.
void main() {
  late HttpServer server;
  late AppSession session;
  late AlertsStore store;

  /// What the fake server currently holds for the signed-in user, newest first.
  var inbox = <Map<String, dynamic>>[];
  final requests = <String>[];
  final failing = <String>{}; // "METHOD /path" that should answer 500

  Map<String, dynamic> row(String id, {String title = 'Ready for pickup', bool read = false, String kind = 'rma', String? ref, String? message, DateTime? at}) => {
    'id': id,
    'title': title,
    'message': message ?? 'RMA-$id',
    'kind': kind,
    'ref': ref,
    'isRead': read,
    'createdAt': (at ?? DateTime.now()).toUtc().toIso8601String(),
  };

  setUp(() async {
    inbox = [];
    requests.clear();
    failing.clear();
    server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    server.listen((req) async {
      final key = '${req.method} ${req.uri.path}';
      requests.add(req.uri.hasQuery ? '$key?${req.uri.query}' : key);
      req.response.headers.contentType = ContentType.json;
      if (failing.contains(key)) {
        req.response.statusCode = 500;
        req.response.write(jsonEncode({'error': 'boom'}));
      } else if (req.method == 'GET' && req.uri.path == '/api/notifications') {
        final limit = int.parse(req.uri.queryParameters['limit'] ?? '30');
        final before = req.uri.queryParameters['before'];
        var rows = inbox.where((r) => before == null || DateTime.parse(r['createdAt'] as String).isBefore(DateTime.parse(before))).toList();
        final more = rows.length > limit;
        rows = rows.take(limit).toList();
        req.response.write(jsonEncode({'notifications': rows, 'unread': inbox.where((r) => r['isRead'] != true).length, 'hasMore': more}));
      } else if (req.method == 'PATCH' && req.uri.path.endsWith('/read')) {
        final id = req.uri.pathSegments[req.uri.pathSegments.length - 2];
        final hit = inbox.where((r) => r['id'] == id).toList();
        if (hit.isEmpty) {
          req.response.statusCode = 404;
          req.response.write(jsonEncode({'error': 'Notification not found.'}));
        } else {
          hit.first['isRead'] = true;
          req.response.write(jsonEncode({'success': true}));
        }
      } else if (req.method == 'POST' && req.uri.path == '/api/notifications/read-all') {
        for (final r in inbox) {
          r['isRead'] = true;
        }
        req.response.write(jsonEncode({'success': true}));
      } else {
        req.response.statusCode = 404;
        req.response.write(jsonEncode({'error': 'no route'}));
      }
      await req.response.close();
    });
    session = AppSession()
      ..api.baseUrl = 'http://127.0.0.1:${server.port}'
      ..api.token = 'token'
      ..user = UserSession(id: 'u1', name: 'X', role: 'employee');
    store = session.alerts;
  });

  tearDown(() async {
    store.reset(notify: false);
    await server.close(force: true);
  });

  test('sign-in shows what is waiting without announcing it', () async {
    inbox = [row('2'), row('1')];
    String? toast;
    session.toast.addListener(() => toast = session.toast.value?.message);
    await store.load('u1');
    expect(store.alerts.map((a) => a.id), ['2', '1']);
    expect(store.unread, 2);
    expect(store.loadedOnce, isTrue);
    expect(toast, isNull);
    expect(store.arrivals, 0);
  });

  test('a notification that arrives later is announced once and bumps arrivals', () async {
    inbox = [row('1')];
    await store.load('u1');
    String? toast;
    session.toast.addListener(() => toast = session.toast.value?.message);

    inbox = [row('2', title: 'New on-site ticket', kind: 'onsite'), ...inbox];
    await store.refresh();
    expect(toast, 'New on-site ticket');
    expect(store.arrivals, 1);
    expect(store.unread, 2);

    toast = null;
    await store.refresh(); // nothing new
    expect(toast, isNull);
    expect(store.arrivals, 1);
  });

  test('several arrivals become one summary toast', () async {
    await store.load('u1');
    String? toast;
    session.toast.addListener(() => toast = session.toast.value?.message);
    inbox = [row('3'), row('2'), row('1')];
    await store.refresh();
    expect(toast, '3 new alerts');
  });

  test('something already read on another device never counts as an arrival', () async {
    await store.load('u1');
    inbox = [row('1', read: true)];
    await store.refresh();
    expect(store.arrivals, 0);
    expect(store.unread, 0);
  });

  test('marking read updates straight away and tells the server', () async {
    inbox = [row('1'), row('2')];
    await store.load('u1');
    final a = store.alerts.first;
    await store.markRead(a);
    expect(a.read, isTrue);
    expect(store.unread, 1);
    expect(requests, contains('PATCH /api/notifications/1/read'));
    expect(inbox.first['isRead'], isTrue);
  });

  test('if the server cannot be reached the alert goes back to unread', () async {
    inbox = [row('1')];
    await store.load('u1');
    failing.add('PATCH /api/notifications/1/read');
    await store.markRead(store.alerts.single);
    expect(store.alerts.single.read, isFalse);
    expect(store.unread, 1);
  });

  test('a 404 (not this user\'s, or gone) stays read — nothing to retry', () async {
    inbox = [row('1')];
    await store.load('u1');
    inbox = []; // vanished on the server
    await store.markRead(store.alerts.single);
    expect(store.alerts.single.read, isTrue);
    expect(store.unread, 0);
  });

  test('mark all read', () async {
    inbox = [row('1'), row('2')];
    await store.load('u1');
    await store.markAllRead();
    expect(store.unread, 0);
    expect(store.alerts.every((a) => a.read), isTrue);
    expect(requests, contains('POST /api/notifications/read-all'));
    expect(inbox.every((r) => r['isRead'] == true), isTrue);
  });

  test('mark all read is undone if the server refuses', () async {
    inbox = [row('1'), row('2')];
    await store.load('u1');
    failing.add('POST /api/notifications/read-all');
    await store.markAllRead();
    expect(store.unread, 2);
    expect(store.alerts.every((a) => !a.read), isTrue);
  });

  test('a failed refresh keeps what is already shown', () async {
    inbox = [row('1')];
    await store.load('u1');
    failing.add('GET /api/notifications');
    await store.refresh();
    expect(store.alerts.length, 1);
    expect(store.unread, 1);
  });

  test('older pages load on request and survive the next refresh', () async {
    final now = DateTime.now();
    inbox = [for (var i = 0; i < 50; i++) row('n$i', at: now.subtract(Duration(minutes: i)))];
    await store.load('u1');
    expect(store.alerts.length, 40);
    expect(store.hasMore, isTrue);

    await store.loadMore();
    expect(store.alerts.length, 50);
    expect(store.hasMore, isFalse);

    await store.refresh();
    expect(store.alerts.length, 50, reason: 'the older page is kept');
    expect(store.hasMore, isFalse);
  });

  test('signing out empties the inbox and ignores a reply that lands afterwards', () async {
    inbox = [row('1')];
    final pending = store.load('u1');
    store.reset();
    await pending;
    expect(store.alerts, isEmpty);
    expect(store.unread, 0);
  });

  test('the next user gets their own inbox, not the previous one\'s', () async {
    inbox = [row('1')];
    await store.load('u1');
    inbox = [row('9', title: 'For the next person')];
    await store.load('u2');
    expect(store.alerts.map((a) => a.id), ['9']);
  });

  group('reading what the server sends', () {
    test('kinds map to what the app shows; unknown ones fall back to system', () {
      expect(AppAlert.fromServer(row('1', kind: 'challan')).kind, AlertKind.challan);
      expect(AppAlert.fromServer(row('1', kind: 'inquiry')).kind, AlertKind.inquiry);
      expect(AppAlert.fromServer(row('1', kind: 'somethingNew')).kind, AlertKind.system);
    });

    test('the record it is about comes through for opening on tap', () {
      final a = AppAlert.fromServer(row('1', ref: 'abc123', message: '2026-ABC123 · Laptop'));
      expect(a.ref, 'abc123');
      expect(a.sub, '2026-ABC123 · Laptop');
    });

    test('an old firm-wide notification without a ref falls back to the ticket named in its text', () {
      final a = AppAlert.fromServer({'id': 'x', 'title': 'On-site ticket OS-2025-0009 closed by Old.', 'message': '', 'kind': 'onsite', 'ref': null, 'isRead': false, 'createdAt': DateTime.now().toIso8601String()});
      expect(a.ref, 'OS-2025-0009');
    });

    test('a notification with no title still shows something', () {
      expect(AppAlert.fromServer({'id': 'x', 'title': '', 'message': '', 'kind': 'system', 'isRead': false, 'createdAt': DateTime.now().toIso8601String()}).title, 'Notification');
    });
  });
}
