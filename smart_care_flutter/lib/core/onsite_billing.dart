import 'onsite_parts.dart';

/// What an on-site job costs the customer and how it can be paid: a mirror of
/// the server's rules (lib/utils/on-site-billing.ts) so the closing screen can
/// show the amount due as the engineer fills it in. The server always works it
/// out again itself, and its answer is the one that counts.
///
///  - A job that needed parts is billed exactly as the office approved it.
///  - Otherwise the engineer's service charge is what's due, and an engineer can
///    only charge an out-of-warranty product whose warranty was checked.
const kPaymentModes = {'cash': 'Cash', 'online': 'Online'};

class OnsiteBilling {
  const OnsiteBilling({required this.fromParts, required this.warranty, required this.partsCost, required this.serviceCharge, required this.amountDue, required this.parts});

  /// True when the office's approved part quotes decide the amount.
  final bool fromParts;

  /// `'in_warranty'`, `'out_of_warranty'`, or null when the warranty wasn't checked.
  final String? warranty;
  final double partsCost;
  final double serviceCharge;
  final double amountDue;
  final List<({String name, int quantity})> parts;
}

double _round2(double n) => (n * 100).round() / 100;
double _num(dynamic v) => v is num ? v.toDouble() : (double.tryParse('${v ?? ''}') ?? 0);

/// [serviceCharge] is what the engineer typed (ignored when the office priced parts).
OnsiteBilling computeBilling(Map<String, dynamic> job, {double serviceCharge = 0}) {
  final warranty = effectiveWarrantyOf(job);
  final received = [for (final p in partRequestsOf(job)) if ('${p['status']}' == 'received' && p['quote'] is Map) p];
  if (received.isNotEmpty) {
    double sum(String key) => _round2(received.fold<double>(0, (s, p) => s + _num((p['quote'] as Map)[key])));
    return OnsiteBilling(
      fromParts: true,
      warranty: warranty,
      partsCost: sum('partsCost'),
      serviceCharge: sum('serviceCharge'),
      amountDue: sum('collectFromCustomer'),
      parts: [
        for (final p in received)
          for (final i in (p['items'] as List? ?? const []).whereType<Map>()) (name: '${i['name']}', quantity: int.tryParse('${i['quantity']}') ?? 1),
      ],
    );
  }
  final charge = warranty == 'out_of_warranty' ? _round2(serviceCharge < 0 ? 0 : serviceCharge) : 0.0;
  return OnsiteBilling(fromParts: false, warranty: warranty, partsCost: 0, serviceCharge: charge, amountDue: charge, parts: const []);
}

/// Why the payment can't be submitted yet, or null if it's fine. Mirrors the server's rules for an engineer.
String? paymentProblem({required double amountDue, required String? mode, required double? amountCollected, required String notes, required bool hasScreenshot}) {
  if (amountDue <= 0) return null;
  if (mode == null || !kPaymentModes.containsKey(mode)) return 'Choose cash or online.';
  if (amountCollected == null || amountCollected < 0) return 'Enter the amount collected.';
  if (amountCollected > amountDue) return "The amount collected can't be more than the amount due.";
  if (amountCollected < amountDue && notes.trim().length < 3) return "Say why the full amount wasn't collected.";
  if (mode == 'online' && amountCollected > 0 && !hasScreenshot) return 'Upload a screenshot of the online payment.';
  return null;
}
