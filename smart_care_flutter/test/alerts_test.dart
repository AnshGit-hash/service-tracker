import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/alerts.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/session.dart';

AppAlert? _rmaAlert(String id, String? before, String now) => before == null
    ? AppAlert(id: 'rma:$id:new', kind: AlertKind.rma, title: 'New repair $id', at: DateTime.now())
    : AppAlert(id: 'rma:$id:$now', kind: AlertKind.rma, title: '$id is now $now', at: DateTime.now());

void main() {
  late AppSession session;
  late AlertsStore store;

  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    session = AppSession()..user = UserSession(id: 'u1', name: 'X', role: 'customer');
    store = session.alerts;
    await store.load('u1');
  });

  int observe(Map<String, String> states, {String Function(int)? bulk}) => store.observe(source: 'rma', states: states, build: _rmaAlert, bulkTitle: bulk);

  test('the first look only records a baseline — no backlog of alerts', () {
    expect(observe({'A': 'in_for_service', 'B': 'closed'}), 0);
    expect(store.alerts, isEmpty);
  });

  test('a status change becomes one unread alert', () {
    observe({'A': 'in_for_service'});
    expect(observe({'A': 'back_from_service'}), 1);
    expect(store.alerts.single.title, 'A is now back_from_service');
    expect(store.unread, 1);
  });

  test('a new record after the baseline is announced; unchanged ones are not', () {
    observe({'A': 'x'});
    observe({'A': 'x', 'B': 'y'});
    expect(store.alerts.map((a) => a.title), ['New repair B']);
  });

  test('the same change is never alerted twice', () {
    observe({'A': 'x'});
    observe({'A': 'y'});
    observe({'A': 'x'});
    observe({'A': 'y'}); // flips back to a state it already alerted for
    expect(store.alerts.where((a) => a.title == 'A is now y'), hasLength(1));
  });

  test('a burst of changes collapses into one summary alert', () {
    observe({for (var i = 0; i < 30; i++) 'R$i': 'a'});
    final added = observe({for (var i = 0; i < 30; i++) 'R$i': 'b'}, bulk: (n) => '$n repairs changed');
    expect(added, 1);
    expect(store.alerts.single.title, '30 repairs changed');
  });

  test('marking read updates the unread count', () async {
    observe({'A': 'x', 'B': 'x'});
    observe({'A': 'y', 'B': 'y'});
    expect(store.unread, 2);
    await store.markRead(store.alerts.first);
    expect(store.unread, 1);
    await store.markAllRead();
    expect(store.unread, 0);
  });

  test('alerts and the baseline survive a restart, so changes while away are caught', () async {
    observe({'A': 'x'});
    observe({'A': 'y'});
    await Future<void>.delayed(const Duration(milliseconds: 20)); // let the async save land

    final fresh = AlertsStore(session);
    await fresh.load('u1');
    expect(fresh.alerts, hasLength(1));

    // The app was closed; the repair moved on meanwhile.
    fresh.observe(source: 'rma', states: {'A': 'z'}, build: _rmaAlert);
    expect(fresh.alerts.map((a) => a.title), containsAll(['A is now y', 'A is now z']));
  });

  test('each user has their own inbox', () async {
    observe({'A': 'x'});
    observe({'A': 'y'});
    await Future<void>.delayed(const Duration(milliseconds: 20));
    final other = AlertsStore(session);
    await other.load('u2');
    expect(other.alerts, isEmpty);
  });

  group('server notifications (firm admin)', () {
    AppAlert srv(String id, {bool read = false}) => AppAlert(id: 'srv:$id', serverId: id, kind: AlertKind.system, title: 'Payment due', at: DateTime.now(), read: read);

    test('the first sync lists what is waiting without announcing it', () {
      String? toast;
      session.toast.addListener(() => toast = session.toast.value?.message);
      store.mergeServer([srv('1'), srv('2')]);
      expect(store.unread, 2);
      expect(toast, isNull);
    });

    test('later arrivals are announced, and server-read ones are marked read here', () {
      store.mergeServer([srv('1')]);
      String? toast;
      session.toast.addListener(() => toast = session.toast.value?.message);
      store.mergeServer([srv('1', read: true), srv('2')]);
      expect(toast, 'Payment due');
      expect(store.alerts.firstWhere((a) => a.serverId == '1').read, isTrue);
      expect(store.unread, 1);
    });
  });
}
