import 'package:flutter_test/flutter_test.dart';
import 'package:smart_care_flutter/core/onsite_ticket.dart';

TicketDraft valid() => TicketDraft()
  ..customerName = 'Rahul'
  ..customerPhone = '9876543210'
  ..address = '12 Main St'
  ..productName = 'Split AC'
  ..problem = 'Not cooling';

void main() {
  group('choices', () {
    test('a label is found by value; unknown or missing values have none', () {
      expect(choiceLabel(serviceTypes, 'amc'), 'AMC visit');
      expect(choiceLabel(priorities, 'urgent'), 'Urgent');
      expect(choiceLabel(issueCategories, 'noise_or_leak'), 'Noise, smell or leak');
      expect(choiceLabel(timeSlots, 'evening'), startsWith('Evening'));
      expect(choiceLabel(serviceTypes, 'installation'), '');
      expect(choiceLabel(serviceTypes, null), '');
    });

    test('the lists match the server (values, in order)', () {
      expect(serviceTypes.map((c) => c.value), ['repair', 'maintenance', 'inspection', 'amc']);
      expect(priorities.map((c) => c.value), ['normal', 'urgent']);
      expect(issueCategories.map((c) => c.value), ['not_working', 'performance', 'noise_or_leak', 'physical_damage', 'display_or_controls', 'other']);
      expect(timeSlots.map((c) => (c.value, c.startHour)), [('anytime', 9), ('morning', 9), ('afternoon', 12), ('evening', 16)]);
    });
  });

  group('phone numbers', () {
    test('any spelling of a 10-digit number is valid', () {
      for (final p in ['9876543210', '+91 98765-43210', '098765 43210', '919876543210']) {
        expect(isValidPhone10(p), isTrue, reason: p);
      }
      for (final p in ['12345', '', '98765432100', 'abcdefghij']) {
        expect(isValidPhone10(p), isFalse, reason: p);
      }
      expect(isValidPhone10(null), isFalse);
    });

    test('two spellings of one number compare equal', () => expect(localPhoneDigits('+91 98765 43210'), localPhoneDigits('09876543210')));
  });

  group('urgent tickets', () {
    test('urgent while open, not once closed or cancelled', () {
      expect(isUrgentTicket({'priority': 'urgent', 'status': 'open'}), isTrue);
      expect(isUrgentTicket({'priority': 'urgent', 'status': 'work_in_progress'}), isTrue);
      expect(isUrgentTicket({'priority': 'urgent', 'status': 'closed'}), isFalse);
      expect(isUrgentTicket({'priority': 'urgent', 'status': 'cancelled'}), isFalse);
      expect(isUrgentTicket({'priority': 'normal', 'status': 'open'}), isFalse);
      expect(isUrgentTicket({'status': 'open'}), isFalse, reason: 'old tickets have no priority');
    });
  });

  group('visit time', () {
    test('the day at the slot start', () {
      final day = DateTime(2026, 9, 21);
      expect(visitTimeFor(day, 'morning'), DateTime(2026, 9, 21, 9));
      expect(visitTimeFor(day, 'afternoon'), DateTime(2026, 9, 21, 12));
      expect(visitTimeFor(day, 'evening'), DateTime(2026, 9, 21, 16));
      expect(visitTimeFor(day, 'anytime'), DateTime(2026, 9, 21, 9));
      expect(visitTimeFor(day, 'nonsense'), DateTime(2026, 9, 21, 9));
    });
  });

  group('warranty hint', () {
    final now = DateTime(2026, 9, 20);
    test('nothing until both the date and the months are known', () {
      expect(warrantyHint(null, '24', now: now), isNull);
      expect(warrantyHint(DateTime.utc(2025, 3, 1), '', now: now), isNull);
      expect(warrantyHint(DateTime.utc(2025, 3, 1), 'abc', now: now), isNull);
    });
    test('under warranty until the end date', () {
      final h = warrantyHint(DateTime.utc(2025, 3, 1), '24', now: now)!;
      expect(h.ended, isFalse);
      expect(h.expires, DateTime.utc(2027, 3, 1));
    });
    test('ended after it; still in warranty on the last day', () {
      expect(warrantyHint(DateTime.utc(2024, 9, 20), '12', now: now)!.ended, isTrue);
      expect(warrantyHint(DateTime.utc(2025, 9, 20), '12', now: now)!.ended, isFalse, reason: 'expires 20 Sep 2026 = today: still covered');
    });
    test('a month-end purchase clamps (31 Jan + 1 month = 28 Feb)', () => expect(warrantyHint(DateTime.utc(2026, 1, 31), '1', now: now)!.expires, DateTime.utc(2026, 2, 28)));
  });

  group('validation', () {
    test('a complete ticket is fine', () => expect(valid().problemWith(), isNull));

    test('each required field is asked for', () {
      expect((valid()..customerName = '  ').problemWith(), contains("customer's name, phone number and address"));
      expect((valid()..customerPhone = '').problemWith(), contains("customer's name, phone number and address"));
      expect((valid()..address = '').problemWith(), contains("customer's name, phone number and address"));
      expect((valid()..productName = '').problemWith(), contains('product and the reported issue'));
      expect((valid()..problem = ' ').problemWith(), contains('product and the reported issue'));
    });

    test('phone numbers must be 10 digits', () {
      expect((valid()..customerPhone = '12345').problemWith(), contains('valid 10-digit customer phone'));
      expect((valid()..alternatePhone = '12').problemWith(), contains('alternate phone'));
      expect((valid()..alternatePhone = '9811111111').problemWith(), isNull);
      expect((valid()..contactPhone = '12').problemWith(), contains('on-site contact'));
    });

    test('the map link must be http(s)', () {
      expect((valid()..mapLink = 'javascript:alert(1)').problemWith(), contains('http'));
      expect((valid()..mapLink = 'maps.google.com/x').problemWith(), contains('http'));
      expect((valid()..mapLink = 'https://maps.google.com/?q=1,2').problemWith(), isNull);
    });

    test('the purchase date can be today but not tomorrow', () {
      final now = DateTime(2026, 9, 20, 15);
      expect((valid()..purchaseDate = DateTime.utc(2026, 9, 20)).problemWith(now: now), isNull);
      expect((valid()..purchaseDate = DateTime.utc(2026, 9, 21)).problemWith(now: now), contains('future'));
    });

    test('warranty months must be a whole number', () {
      expect((valid()..warrantyMonths = '24').problemWith(), isNull);
      expect((valid()..warrantyMonths = '1.5').problemWith(), contains('whole number'));
      expect((valid()..warrantyMonths = '-1').problemWith(), contains('whole number'));
      expect((valid()..warrantyMonths = '1234').problemWith(), contains('whole number'));
    });

    test('a visit date needs an engineer', () {
      expect((valid()..visitDate = DateTime.utc(2026, 9, 21)).problemWith(), contains('engineer'));
      expect((valid()
            ..engineerId = 'e1'
            ..visitDate = DateTime.utc(2026, 9, 21))
          .problemWith(), isNull);
    });
  });

  group('the request body', () {
    test('a plain new ticket: defaults, empty extras, no assignment', () {
      final b = valid().toBody(editing: false);
      expect(b['customerDetails'], {'name': 'Rahul', 'phone': '9876543210', 'alternatePhone': '', 'address': '12 Main St', 'pincode': ''});
      expect(b['productDetails'], {'name': 'Split AC', 'model': '', 'serialNumber': '', 'problemDescription': 'Not cooling'});
      expect(b['serviceType'], 'repair');
      expect(b['priority'], 'normal');
      expect(b['issueCategory'], '');
      expect(b['billingDetails'], {'billerName': '', 'billingDate': null, 'warrantyMonths': null, 'invoiceUrl': ''});
      expect((b['siteDetails'] as Map)['preferredTimeSlot'], 'anytime');
      expect(b['notifyCustomer'], true);
      expect(b['saveContact'], false);
      expect(b.containsKey('assignment'), isFalse);
    });

    test('everything filled in, trimmed', () {
      final d = valid()
        ..customerName = '  Rahul K  '
        ..serviceType = 'amc'
        ..priority = 'urgent'
        ..issueCategory = 'performance'
        ..purchaseDate = DateTime.utc(2025, 3, 1)
        ..warrantyMonths = ' 24 '
        ..biller = 'Shop'
        ..invoiceUrl = 'https://storage.example/onsite/i.jpg'
        ..landmark = ' Blue gate '
        ..contactName = 'Sita'
        ..contactPhone = '9811111111'
        ..timeSlot = 'afternoon'
        ..notifyCustomer = false
        ..saveContact = true;
      final b = d.toBody(editing: false);
      expect((b['customerDetails'] as Map)['name'], 'Rahul K');
      expect(b['priority'], 'urgent');
      expect(b['billingDetails'], {'billerName': 'Shop', 'billingDate': '2025-03-01', 'warrantyMonths': 24, 'invoiceUrl': 'https://storage.example/onsite/i.jpg'});
      expect(b['siteDetails'], {'landmark': 'Blue gate', 'mapLink': '', 'contactName': 'Sita', 'contactPhone': '9811111111', 'preferredTimeSlot': 'afternoon'});
      expect(b['notifyCustomer'], false);
      expect(b['saveContact'], true);
    });

    test('assigning while creating: engineer, visit time as UTC, note', () {
      final d = valid()
        ..engineerId = 'eng1'
        ..visitDate = DateTime.utc(2026, 9, 22)
        ..timeSlot = 'afternoon'
        ..assignmentNotes = ' Call first ';
      final a = d.toBody(editing: false)['assignment'] as Map;
      expect(a['engineerId'], 'eng1');
      expect(a['notes'], 'Call first');
      expect(DateTime.parse(a['expectedVisitAt'] as String), DateTime(2026, 9, 22, 12).toUtc());
    });

    test('an engineer without a visit date is assigned with no time', () {
      final a = (valid()..engineerId = 'eng1').toBody(editing: false)['assignment'] as Map;
      expect(a['expectedVisitAt'], isNull);
    });

    test('editing sends no create-only fields, even if they were set', () {
      final d = valid()
        ..engineerId = 'eng1'
        ..notifyCustomer = false
        ..saveContact = true;
      final b = d.toBody(editing: true);
      expect(b.containsKey('assignment'), isFalse);
      expect(b.containsKey('notifyCustomer'), isFalse);
      expect(b.containsKey('saveContact'), isFalse);
      expect(b.containsKey('priority'), isTrue);
    });
  });

  group('filling the form from a ticket', () {
    test('an old ticket (none of the newer fields) gets sensible defaults', () {
      final d = TicketDraft.fromJob({
        'customerDetails': {'name': 'Old', 'phone': '9876543210', 'address': 'a'},
        'productDetails': {'name': 'Fan', 'problemDescription': 'Noisy'},
      });
      expect(d.customerName, 'Old');
      expect(d.productName, 'Fan');
      expect(d.serviceType, 'repair');
      expect(d.priority, 'normal');
      expect(d.issueCategory, '');
      expect(d.timeSlot, 'anytime');
      expect(d.purchaseDate, isNull);
      expect(d.warrantyMonths, '');
      expect(d.problemWith(), isNull, reason: 'it can be saved as it is');
    });

    test('a full ticket comes through, and the purchase day is the UTC day', () {
      final d = TicketDraft.fromJob({
        'customerDetails': {'name': 'Nisha', 'phone': '9855500001', 'address': 'a', 'pincode': '226010', 'alternatePhone': '9811111111'},
        'productDetails': {'name': 'Split AC', 'model': 'SA-15', 'serialNumber': 'SN1', 'problemDescription': 'Loud'},
        'billingDetails': {'billerName': 'Shop', 'billingDate': '2025-03-01T00:00:00.000Z', 'warrantyMonths': 24, 'invoiceUrl': 'https://x/onsite/i.jpg'},
        'serviceType': 'maintenance',
        'priority': 'urgent',
        'issueCategory': 'noise_or_leak',
        'siteDetails': {'landmark': 'Blue gate', 'mapLink': 'https://m', 'contactName': 'Sita', 'contactPhone': '9811111111', 'preferredTimeSlot': 'morning'},
      });
      expect(d.serviceType, 'maintenance');
      expect(d.priority, 'urgent');
      expect(d.issueCategory, 'noise_or_leak');
      expect(d.purchaseDate, DateTime.utc(2025, 3, 1));
      expect(d.warrantyMonths, '24');
      expect(d.biller, 'Shop');
      expect(d.invoiceUrl, 'https://x/onsite/i.jpg');
      expect(d.landmark, 'Blue gate');
      expect(d.timeSlot, 'morning');
    });

    test('values the app does not know are ignored rather than sent back', () {
      final d = TicketDraft.fromJob({
        'customerDetails': {'name': 'x', 'phone': '9876543210', 'address': 'a'},
        'productDetails': {'name': 'x', 'problemDescription': 'x'},
        'serviceType': 'installation',
        'issueCategory': 'haunted',
        'siteDetails': {'preferredTimeSlot': 'midnight'},
      });
      expect((d.serviceType, d.issueCategory, d.timeSlot), ('repair', '', 'anytime'));
    });

    test('editing a ticket and saving it unchanged sends back what it had', () {
      final job = {
        'customerDetails': {'name': 'Nisha', 'phone': '9855500001', 'address': 'a', 'pincode': '226010', 'alternatePhone': ''},
        'productDetails': {'name': 'Split AC', 'model': 'SA-15', 'serialNumber': 'SN1', 'problemDescription': 'Loud'},
        'billingDetails': {'billerName': 'Shop', 'billingDate': '2025-03-01T00:00:00.000Z', 'warrantyMonths': 24, 'invoiceUrl': ''},
        'serviceType': 'maintenance',
        'priority': 'urgent',
        'issueCategory': 'performance',
        'siteDetails': {'landmark': 'Blue gate', 'mapLink': '', 'contactName': '', 'contactPhone': '', 'preferredTimeSlot': 'evening'},
      };
      final b = TicketDraft.fromJob(job).toBody(editing: true);
      expect(b['billingDetails'], {'billerName': 'Shop', 'billingDate': '2025-03-01', 'warrantyMonths': 24, 'invoiceUrl': ''});
      expect(b['serviceType'], 'maintenance');
      expect(b['priority'], 'urgent');
      expect(b['issueCategory'], 'performance');
      expect((b['siteDetails'] as Map)['preferredTimeSlot'], 'evening');
      expect((b['siteDetails'] as Map)['landmark'], 'Blue gate');
    });
  });
}
