import 'package:flutter_test/flutter_test.dart';
import 'package:smart_care_flutter/core/whatsapp.dart';

void main() {
  group('whatsappNumber', () {
    test('turns the ways Indian numbers are typed into international form', () {
      for (final raw in ['9876543210', '98765 43210', '+91 98765 43210', '+91-98765-43210', '09876543210', '91 98765 43210', '919876543210', ' (98765) 43210 ']) {
        expect(whatsappNumber(raw), '919876543210', reason: raw);
      }
    });

    test('keeps other countries\' numbers and rejects junk', () {
      expect(whatsappNumber('+44 20 7946 0958'), '442079460958');
      expect(whatsappNumber(null), isNull);
      expect(whatsappNumber(''), isNull);
      expect(whatsappNumber('12345'), isNull);
      expect(whatsappNumber('abc'), isNull);
    });
  });

  group('whatsappUri', () {
    test('opens the customer\'s chat with the text filled in', () {
      final u = whatsappUri(phone: '98765 43210', text: 'Hi & bye');
      expect(u.host, 'wa.me');
      expect(u.path, '/919876543210');
      expect(u.queryParameters['text'], 'Hi & bye');
      expect(u.toString(), contains('Hi%20%26%20bye'));
    });

    test('with no number lets the user pick the chat', () {
      final u = whatsappUri(phone: null, text: 'x');
      expect(u.path, '/');
      expect(u.queryParameters['text'], 'x');
    });
  });

  group('rmaStatusMessage', () {
    final rma = {
      'rmaCode': '2026-296680',
      'status': 'back_from_service',
      'requesterInfo': {'name': 'RKDK GROUP', 'phone': '9598450450'},
      'firmInfo': {'name': 'RKDK Group'},
      'servicedProducts': [
        {'productName': 'ZOEL 4CH POE SWITCH', 'items': [{}]},
        {'productName': 'DAICHI 500GB HDD', 'items': [{}, {}]},
      ],
    };

    test('greets the customer, says the status in plain words and lists the items', () {
      final m = rmaStatusMessage(rma);
      expect(m, startsWith('Hello RKDK GROUP, here is the update on your repair 2026-296680 at RKDK Group:'));
      expect(m, contains('Status: Ready for pickup'));
      expect(m, contains('• ZOEL 4CH POE SWITCH\n'));
      expect(m, contains('• DAICHI 500GB HDD × 2'));
      expect(m, contains('https://smarttcare.com/track'));
      expect(m, contains('2026-296680'));
    });

    test('a customer forwarding their own repair is not greeted by name', () {
      final m = rmaStatusMessage(rma, forwarding: true);
      expect(m, startsWith('Repair update — 2026-296680 at RKDK Group:'));
      expect(m, isNot(contains('Hello')));
    });

    test('closed reads Delivered, and missing details do not break it', () {
      expect(rmaStatusMessage({'rmaCode': 'X1', 'status': 'closed'}), contains('Status: Delivered'));
      expect(rmaStatusMessage({'rmaCode': 'X1'}), startsWith('Hello, here is the update on your repair X1:'));
    });
  });
}
