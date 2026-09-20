/// Warranty and part-cost rules for on-site jobs. A mirror of the server's
/// (lib/utils/on-site-warranty.ts) so the engineer sees the result as they
/// fill the form; the server always works the decision out again itself.
///
/// A product is OUT of warranty when it failed from water damage, physical
/// damage or high voltage, when the warranty period counted from the sale date
/// is over, or when there is no invoice to prove the sale (the office can
/// override). Otherwise it is IN warranty.
const kWarrantyExclusions = {
  'water_damage': 'Water damage',
  'physical_damage': 'Physical damage',
  'high_voltage': 'High voltage',
};

const kWarrantyReasonLabels = {
  ...kWarrantyExclusions,
  'expired': 'Warranty period over',
  'no_invoice': 'No invoice to prove the sale',
};

const kMaxWarrantyMonths = 120;

class WarrantyResult {
  const WarrantyResult({required this.inWarranty, required this.reasons, this.expiresOn});
  final bool inWarranty;
  final List<String> reasons;

  /// Last day of warranty, when the sale date and period are known.
  final DateTime? expiresOn;
}

DateTime _day(DateTime d) => DateTime.utc(d.year, d.month, d.day);

/// Adds calendar months keeping the day of month (or the month's last day: 31 Jan + 1 month = 28 Feb).
DateTime addMonthsUtc(DateTime date, int months) {
  final m = date.month - 1 + months;
  final year = date.year + (m / 12).floor();
  final month = (m % 12 + 12) % 12 + 1;
  final lastDay = DateTime.utc(year, month + 1, 0).day;
  return DateTime.utc(year, month, date.day < lastDay ? date.day : lastDay);
}

/// Throws [FormatException] (message safe to show) when the answers can't be assessed yet.
WarrantyResult assessWarranty({
  DateTime? saleDate,
  int? warrantyMonths,
  required Iterable<String> exclusions,
  required bool noInvoice,
  DateTime? now,
}) {
  final today = _day(now ?? DateTime.now());
  for (final e in exclusions) {
    if (!kWarrantyExclusions.containsKey(e)) throw const FormatException('Unknown warranty condition.');
  }
  if (saleDate != null && _day(saleDate).isAfter(today)) throw const FormatException("The sale date can't be in the future.");
  if (warrantyMonths != null && (warrantyMonths < 0 || warrantyMonths > kMaxWarrantyMonths)) {
    throw const FormatException('Warranty period must be a whole number of months (0–$kMaxWarrantyMonths).');
  }
  if (!noInvoice && (saleDate == null || warrantyMonths == null)) {
    throw const FormatException('Enter the sale date and the warranty period, or mark that there is no invoice.');
  }

  final expiresOn = saleDate != null && warrantyMonths != null ? addMonthsUtc(_day(saleDate), warrantyMonths) : null;
  final reasons = <String>[...{...exclusions}];
  if (noInvoice) reasons.add('no_invoice');
  // In warranty through the whole expiry day.
  if (expiresOn != null && today.isAfter(expiresOn)) reasons.add('expired');
  return WarrantyResult(inWarranty: reasons.isEmpty, reasons: reasons, expiresOn: expiresOn);
}

/// What the customer pays for a part repair: nothing in warranty, otherwise parts + service.
double amountToCollect({required bool inWarranty, required double partsCost, required double serviceCharge}) =>
    inWarranty ? 0 : ((partsCost + serviceCharge) * 100).round() / 100;
