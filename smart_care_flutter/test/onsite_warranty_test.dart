import 'package:flutter_test/flutter_test.dart';
import 'package:smart_care_flutter/core/onsite_parts.dart';
import 'package:smart_care_flutter/core/onsite_warranty.dart';

DateTime d(String s) => DateTime.parse('${s}T00:00:00.000Z');
String? iso(DateTime? x) => x?.toIso8601String().substring(0, 10);

WarrantyResult a({DateTime? sale, int? months, List<String> ex = const [], bool noInvoice = false, String now = '2026-09-20'}) =>
    assessWarranty(saleDate: sale, warrantyMonths: months, exclusions: ex, noInvoice: noInvoice, now: d(now));

void main() {
  // The same cases as the server's checks (scripts/check-onsite-parts.ts), so the two can't drift apart.
  group('warranty rules', () {
    test('in warranty within the period', () {
      final r = a(sale: d('2026-01-10'), months: 12);
      expect(r.inWarranty, isTrue);
      expect(r.reasons, isEmpty);
      expect(iso(r.expiresOn), '2027-01-10');
    });

    test('out of warranty once the period is over', () {
      final r = a(sale: d('2025-01-10'), months: 12);
      expect(r.inWarranty, isFalse);
      expect(r.reasons, ['expired']);
      expect(iso(r.expiresOn), '2026-01-10');
    });

    test('the expiry day itself is still in warranty; the next day is not', () {
      expect(a(sale: d('2026-01-10'), months: 12, now: '2027-01-10').inWarranty, isTrue);
      expect(a(sale: d('2026-01-10'), months: 12, now: '2027-01-11').inWarranty, isFalse);
    });

    test('month arithmetic: month ends, leap years, year rollover', () {
      expect(iso(a(sale: d('2026-01-31'), months: 1).expiresOn), '2026-02-28');
      expect(iso(a(sale: d('2023-02-28'), months: 12).expiresOn), '2024-02-28');
      expect(iso(addMonthsUtc(d('2024-01-31'), 1)), '2024-02-29');
      expect(iso(addMonthsUtc(d('2025-11-15'), 3)), '2026-02-15');
    });

    test('each exclusion makes it out of warranty even inside the period', () {
      for (final e in kWarrantyExclusions.keys) {
        final r = a(sale: d('2026-08-01'), months: 24, ex: [e]);
        expect(r.inWarranty, isFalse, reason: e);
        expect(r.reasons, [e]);
      }
    });

    test('several reasons are all listed, once each', () {
      final r = a(sale: d('2024-01-01'), months: 12, ex: ['water_damage', 'high_voltage', 'water_damage']);
      expect(r.reasons, ['water_damage', 'high_voltage', 'expired']);
    });

    test('no invoice: out of warranty and needs no date; a given date still gets an expiry', () {
      final r = a(noInvoice: true);
      expect(r.inWarranty, isFalse);
      expect(r.reasons, ['no_invoice']);
      expect(r.expiresOn, isNull);
      expect(iso(a(noInvoice: true, sale: d('2026-01-10'), months: 12).expiresOn), '2027-01-10');
    });

    test('an invoice needs a sale date and a period', () {
      expect(() => a(months: 12), throwsFormatException);
      expect(() => a(sale: d('2026-01-10')), throwsFormatException);
    });

    test('future sale dates, bad periods and unknown conditions are refused', () {
      expect(() => a(sale: d('2026-09-21'), months: 12), throwsFormatException);
      expect(() => a(sale: d('2026-01-10'), months: -1), throwsFormatException);
      expect(() => a(sale: d('2026-01-10'), months: 999), throwsFormatException);
      expect(() => a(sale: d('2026-01-10'), months: 12, ex: ['lightning']), throwsFormatException);
    });

    test('sale today is fine; a zero-month warranty ends at the end of the sale day', () {
      expect(a(sale: d('2026-09-20'), months: 12).inWarranty, isTrue);
      expect(a(sale: d('2026-09-19'), months: 0).inWarranty, isFalse);
      expect(a(sale: d('2026-09-20'), months: 0).inWarranty, isTrue);
    });
  });

  group('amount to collect', () {
    test('in warranty nothing is collected; out of warranty it is parts plus service', () {
      expect(amountToCollect(inWarranty: true, partsCost: 1500, serviceCharge: 300), 0);
      expect(amountToCollect(inWarranty: false, partsCost: 1500, serviceCharge: 300), 1800);
      expect(amountToCollect(inWarranty: false, partsCost: 10.1, serviceCharge: 0.2), 10.3);
    });
  });

  group('reading a job', () {
    Map<String, dynamic> job({Map? warranty, List parts = const []}) => {'warranty': warranty, 'partRequests': parts};

    test('warranty checked or not; the office override wins', () {
      expect(warrantyCheckedOf(job()), isFalse);
      expect(effectiveWarrantyOf(job()), isNull);
      expect(effectiveWarrantyOf(job(warranty: {'decision': 'in_warranty'})), 'in_warranty');
      expect(effectiveWarrantyOf(job(warranty: {'decision': 'in_warranty', 'override': {'decision': 'out_of_warranty'}})), 'out_of_warranty');
      expect(effectiveWarrantyOf(job(warranty: {'decision': 'out_of_warranty', 'override': null})), 'out_of_warranty');
    });

    test('the open part request is the one that is not finished', () {
      final j = job(parts: [
        {'_id': 'a', 'status': 'received'},
        {'_id': 'b', 'status': 'cancelled'},
        {'_id': 'c', 'status': 'quoted'},
      ]);
      expect(activePartOf(j)?['_id'], 'c');
      expect(needsPricing(j), isFalse);
      expect(needsPricing(job(parts: [{'status': 'requested'}])), isTrue);
      expect(activePartOf(job(parts: [{'status': 'received'}])), isNull);
      expect(activePartOf(job()), isNull);
    });

    test('items are summarised with quantities', () {
      expect(partItemsSummary({'items': [{'name': 'Compressor', 'quantity': 1}, {'name': 'Capacitor', 'quantity': 2}]}), 'Compressor, Capacitor ×2');
      expect(partItemsSummary({}), '');
    });

    test('the amount to collect comes from the open request\'s quote', () {
      expect(collectAmountOf(job(parts: [{'status': 'quoted', 'quote': {'collectFromCustomer': 1800}}])), 1800);
      expect(collectAmountOf(job(parts: [{'status': 'requested'}])), isNull);
      expect(collectAmountOf(job(parts: [{'status': 'received', 'quote': {'collectFromCustomer': 5}}])), isNull);
    });
  });
}
