/// How a challan's units travel: out to the service centre (Mark sent) and back again (Receive). Either by
/// courier (courier name, docket number) or carried by a person (who), with an optional charge that is split
/// across the units and added to each customer's balance. Mirrors the website's dispatch / return forms.
library;

enum TravelMode { courier, handCarry }

extension TravelModeWire on TravelMode {
  /// The value the server stores.
  String get wire => this == TravelMode.handCarry ? 'hand_carry' : 'courier';
}

/// What was entered in the courier / hand-carry section.
class LogisticsInput {
  const LogisticsInput({this.enabled = false, this.mode = TravelMode.courier, this.courierName = '', this.docketNumber = '', this.personName = '', this.charge = ''});

  /// Whether the section was opened. It is optional: when closed, nothing about the trip is sent.
  final bool enabled;
  final TravelMode mode;
  final String courierName;
  final String docketNumber;
  final String personName;

  /// The charge as typed.
  final String charge;
}

/// A charge as typed: a number, never below zero; anything unreadable counts as none.
double chargeOf(String text) {
  final n = double.tryParse(text.trim());
  return n == null || n.isNaN || n < 0 ? 0 : n;
}

/// What is wrong with what was entered, or null when it can be sent.
String? logisticsError(LogisticsInput input, {required String hand}) {
  if (!input.enabled) return null;
  if (input.charge.trim().isNotEmpty && (double.tryParse(input.charge.trim()) ?? -1) < 0) return 'Enter the charge as a number, like 150 or 149.50.';
  if (input.mode == TravelMode.handCarry && input.personName.trim().isEmpty) return hand;
  return null;
}

/// The `logistics` object the server takes, or null when the section was left closed. Only what belongs to
/// the chosen mode is sent: a courier name typed before switching to hand carry does not go along.
Map<String, dynamic>? logisticsBody(LogisticsInput input) {
  if (!input.enabled) return null;
  final hand = input.mode == TravelMode.handCarry;
  return {
    'mode': input.mode.wire,
    'courierName': hand ? '' : input.courierName.trim(),
    'docketNumber': hand ? '' : input.docketNumber.trim(),
    'personName': hand ? input.personName.trim() : '',
    'totalCourierCharge': chargeOf(input.charge),
  };
}

/// `₹150.00 ÷ 3 units ≈ ₹50.00 each`, or null when there is no charge or nothing to split it over.
String? shareLine(double total, int units) {
  if (total <= 0 || units <= 0) return null;
  final each = (total * 100 / units).round() / 100;
  return '₹${total.toStringAsFixed(2)} ÷ $units unit${units == 1 ? '' : 's'} ≈ ₹${each.toStringAsFixed(2)} each';
}
