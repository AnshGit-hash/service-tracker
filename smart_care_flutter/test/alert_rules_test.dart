import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/alert_rules.dart';
import 'package:smart_care_flutter/core/alerts.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/session.dart';

Map<String, dynamic> rma(String id, String status, {String customer = 'Sharda', String product = 'HDD'}) => {
      'id': id,
      'rmaCode': 'C-$id',
      'status': status,
      'requesterInfo': {'name': customer},
      'servicedProducts': [
        {'productName': product}
      ],
    };

void main() {
  late AlertsStore store;
  setUp(() async {
    SharedPreferences.setMockInitialValues({});
    final session = AppSession()..user = UserSession(id: 'u', name: 'U', role: 'customer');
    store = session.alerts;
    await store.load('u');
  });

  group('customer', () {
    test('says in plain words what happened to which repair', () {
      observeCustomerRepairs(store, [rma('1', 'gone_for_service')]);
      observeCustomerRepairs(store, [rma('1', 'back_from_service')]);
      expect(store.alerts.single.title, 'Your repair is ready for pickup');
      expect(store.alerts.single.sub, 'C-1 · HDD');
    });

    test('a newly logged repair is announced', () {
      observeCustomerRepairs(store, [rma('1', 'closed')]);
      observeCustomerRepairs(store, [rma('1', 'closed'), rma('2', 'in_for_service')]);
      expect(store.alerts.single.title, 'A new repair was logged');
    });
  });

  group('engineer', () {
    Map<String, dynamic> job(String id, String status) => {'id': id, 'ticketId': 'OS-$id', 'status': status, 'customerDetails': {'name': 'Meera'}};

    test('a new assignment is an alert, their own status changes are not', () {
      observeEngineerJobs(store, [job('1', 'assigned')]);
      observeEngineerJobs(store, [job('1', 'engineer_en_route')]); // they did this
      expect(store.alerts, isEmpty);
      observeEngineerJobs(store, [job('1', 'engineer_en_route'), job('2', 'assigned')]);
      expect(store.alerts.single.title, 'New job assigned to you');
      expect(store.alerts.single.sub, 'OS-2 · Meera');
    });
  });

  group('firm staff', () {
    test('only a repair reaching "ready for pickup" prompts a call', () {
      observeFirmRepairs(store, [rma('1', 'in_house_repair'), rma('2', 'in_for_service')]);
      observeFirmRepairs(store, [rma('1', 'back_from_service'), rma('2', 'gone_for_service')]);
      expect(store.alerts.map((a) => a.title), ['Ready for pickup — call the customer']);
      expect(store.alerts.single.sub, 'C-1 · Sharda');
    });

    test('new on-site tickets and escalations are alerts', () {
      Map<String, dynamic> t(String id, String s) => {'id': id, 'ticketId': 'OS-$id', 'status': s, 'customerDetails': {'name': 'A'}};
      observeFirmOnSite(store, [t('1', 'assigned')]);
      observeFirmOnSite(store, [t('1', 'escalated'), t('2', 'unassigned')]);
      expect(store.alerts.map((a) => a.title), unorderedEquals(['An engineer escalated a ticket', 'New on-site ticket']));
    });

    test('a server message that names an on-site ticket opens that ticket', () {
      mergeFirmNotifications(store, [
        {'_id': 'n9', 'message': 'On-site ticket OS-2026-0001 assigned to ansh.', 'isRead': false, 'createdAt': '2026-09-10T10:00:00Z'},
      ]);
      expect(store.alerts.single.kind, AlertKind.onsite);
      expect(store.alerts.single.ref, 'OS-2026-0001');
    });

    test('server notifications from the firm show up as alerts', () {
      mergeFirmNotifications(store, [
        {'_id': 'n1', 'message': 'Subscription payment is due', 'isRead': false, 'createdAt': '2026-09-19T10:00:00Z'},
        {'_id': 'n2', 'message': 'Old news', 'isRead': true, 'createdAt': '2026-09-01T10:00:00Z'},
      ]);
      expect(store.alerts.first.title, 'Subscription payment is due');
      expect(store.unread, 1);
    });
  });

  group('master admin', () {
    test('only a new pending inquiry is an alert', () {
      Map<String, dynamic> inq(String id, String s) => {'id': id, 'status': s, 'adminName': 'Ravi', 'firmName': 'Ravi Traders'};
      observeInquiries(store, [inq('1', 'pending')]);
      observeInquiries(store, [inq('1', 'resolved'), inq('2', 'pending'), inq('3', 'resolved')]);
      expect(store.alerts.single.title, 'New registration inquiry');
      expect(store.alerts.single.sub, 'Ravi · Ravi Traders');
    });
  });
}
