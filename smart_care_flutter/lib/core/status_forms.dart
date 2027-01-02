/// What the status forms store in a history row, and how a stored row is read back into a form.
///
/// The same rules as the website (`components/modals/status-form-sections.tsx` and
/// `status-entry-edit.ts`), tested against the same examples (`test/fixtures/status_forms.json`).
/// Nothing here adds up a bill: the server does that (`bill-preview`).
library;

import 'status_rules.dart';

// --- The form ----------------------------------------------------------------

class RepairLine {
  RepairLine([this.name = '', this.cost = '']);
  String name;
  String cost;
}

class CustomField {
  CustomField(this.key, this.value, {this.storedKey});
  String key;
  String value;

  /// Set for a detail the row already had.
  final String? storedKey;
}

/// The service center block of a form.
class CenterValue {
  CenterValue({this.registered = true, this.selectedId = '', this.name = '', this.phone = '', this.address = ''});

  /// One of the saved centers; else typed here (a new center).
  bool registered;
  String selectedId, name, phone, address;

  bool sameAs(CenterValue o) => registered == o.registered && selectedId == o.selectedId && name == o.name && phone == o.phone && address == o.address;
  CenterValue copy() => CenterValue(registered: registered, selectedId: selectedId, name: name, phone: phone, address: address);
}

/// Everything that can be typed for a status. Each status uses only its own part.
class StatusForm {
  CenterValue center = CenterValue();

  // Who carries the unit, out or back.
  bool handCarry = false;
  String courierName = '', docketNumber = '', personName = '', courierCharge = '';

  List<RepairLine> lines = [RepairLine()];
  String engineerName = '', notes = '', billDetails = '', finalEstimate = '';
  bool informCustomer = false, waterDamage = false, physicalDamage = false;

  // Closed and replaced.
  bool replaced = false;
  bool fromStock = false;
  String stockId = '', newSerial = '', customerPayableCharge = '', otherCharges = '', chargeNotes = '', handoverNotes = '';
  bool sentByCourier = false;
  String receivedByName = '', receivedByPhone = '', handoverCourier = '', handoverDocket = '';
  String amountCollectedNow = '', paymentMode = 'cash', paymentReference = '';

  String reason = '';

  /// "customer" or "company". Null until staff pick: the suggestion is followed.
  String? payer;
  String payerReason = '';
  List<CustomField> custom = [];

  StatusForm copy() => StatusForm()
    ..center = center.copy()
    ..handCarry = handCarry
    ..courierName = courierName
    ..docketNumber = docketNumber
    ..personName = personName
    ..courierCharge = courierCharge
    ..lines = [for (final l in lines) RepairLine(l.name, l.cost)]
    ..engineerName = engineerName
    ..notes = notes
    ..billDetails = billDetails
    ..finalEstimate = finalEstimate
    ..informCustomer = informCustomer
    ..waterDamage = waterDamage
    ..physicalDamage = physicalDamage
    ..replaced = replaced
    ..fromStock = fromStock
    ..stockId = stockId
    ..newSerial = newSerial
    ..customerPayableCharge = customerPayableCharge
    ..otherCharges = otherCharges
    ..chargeNotes = chargeNotes
    ..handoverNotes = handoverNotes
    ..sentByCourier = sentByCourier
    ..receivedByName = receivedByName
    ..receivedByPhone = receivedByPhone
    ..handoverCourier = handoverCourier
    ..handoverDocket = handoverDocket
    ..amountCollectedNow = amountCollectedNow
    ..paymentMode = paymentMode
    ..paymentReference = paymentReference
    ..reason = reason
    ..payer = payer
    ..payerReason = payerReason
    ..custom = [for (final c in custom) CustomField(c.key, c.value, storedKey: c.storedKey)];
}

/// The details to save, or what is still wrong with what was typed.
class BuildResult {
  const BuildResult.ok(Map<String, dynamic> this.details) : error = null;
  const BuildResult.refused(String this.error) : details = null;
  final Map<String, dynamic>? details;
  final String? error;
  bool get ok => error == null;
}

/// What a form needs to know besides what is typed in it.
class FormContext {
  const FormContext({
    this.edit = false,
    required this.defaultPayer,
    this.storedChargeTo,
    this.firstServiceAmount = false,
    this.centers = const [],
    this.keepCenter,
    this.serialNumber = '',
    this.stock = const [],
    this.estimateOnBill = false,
    this.handoverRequired = true,
    this.newSerialRequired = true,
    this.storedAmount = 0,
  });

  /// A stored row is saved again. The server keeps some keys an edit leaves out, so a cleared field is then
  /// written as an empty value; in a new row it is left out.
  final bool edit;
  final String defaultPayer;
  final String? storedChargeTo;

  /// Edit only: the row billed no repair or service amount so far and gets its first one now.
  final bool firstServiceAmount;
  final List<Map> centers;

  /// Edit only: the stored service center keys, when the center was left as it was.
  final Map<String, dynamic>? keepCenter;
  final String serialNumber;
  final List<Map> stock;

  /// The bill still shows an estimate from intake, so the payer is asked for even with no charge typed.
  final bool estimateOnBill;
  final bool handoverRequired;
  final bool newSerialRequired;
  final num storedAmount;
}

// --- Small readers -----------------------------------------------------------

/// What an amount box holds. Empty is 0. Null when it is not a number of zero or more.
num? amountFromInput(String text) {
  var typed = text.trim();
  if (typed.isEmpty) return 0;
  if (RegExp(r'^\d+\.$').hasMatch(typed)) typed = typed.substring(0, typed.length - 1);
  final amount = num.tryParse(typed);
  return amount == null || !amount.isFinite || amount < 0 ? null : roundToPaise(amount);
}

String _amountToInput(Object? value) {
  final amount = roundToPaise(parseAmount(value));
  return amount > 0 ? numberText(amount) : '';
}

String _text(Object? value) {
  if (value is num && value.isFinite) return numberText(value);
  if (value is! String) return '';
  final text = value.trim();
  return text == 'null' ? '' : text;
}

bool _isBlank(Object? value) => value == null || (value is String && (value.trim().isEmpty || value.trim() == 'null'));
String _plain(Object? value) => value is num ? numberText(value) : '$value';
bool _sameText(Object? a, Object? b) => !_isBlank(a) && !_isBlank(b) && _plain(a).trim() == _plain(b).trim();

/// "Rs. 450.00"
String rupees(num amount) => 'Rs. ${amount.toStringAsFixed(2)}';

num _sum(Iterable<num> costs) => roundToPaise(costs.fold<int>(0, (paise, c) => paise + ((c < 0 ? 0 : c) * 100).round()) / 100);

num repairLinesTotal(List<RepairLine> lines) => _sum(lines.map((l) => amountFromInput(l.cost) ?? 0));

// --- Who pays ----------------------------------------------------------------

/// Company while the unit is in warranty and no damage is marked; else the customer.
String defaultChargeTo(Map? unit) => unit != null && isFlagSet(unit['inWarranty']) && damageLabel(unit).isEmpty ? 'company' : 'customer';

/// Why that payer is suggested, in a few words.
String whoPaysHint(Map? unit) {
  if (unit == null) return '';
  if (!isFlagSet(unit['inWarranty'])) return 'Out of warranty';
  final damage = damageLabel(unit);
  return damage.isEmpty ? 'In warranty, no damage marked' : '$damage marked';
}

/// The unit as it will be once the damage ticked in the form is saved.
Map? unitWithDamage(Map? unit, StatusForm form) => unit == null
    ? null
    : {
        'inWarranty': unit['inWarranty'],
        'waterDamage': isFlagSet(unit['waterDamage']) || form.waterDamage,
        'physicalDamage': isFlagSet(unit['physicalDamage']) || form.physicalDamage,
      };

/// A reason is asked for when the choice goes against the suggestion. An edit that leaves the stored payer alone needs none.
bool whoPaysReasonRequired(String chargeTo, FormContext ctx) => chargeTo != ctx.defaultPayer && !(ctx.edit && chargeTo == (ctx.storedChargeTo ?? 'customer'));

String? _whoPaysError(String chargeTo, String reason, FormContext ctx) {
  if (!whoPaysReasonRequired(chargeTo, ctx) || reason.trim().isNotEmpty) return null;
  return chargeTo == 'company' ? 'Give the reason the company bears this charge.' : 'Give the reason the customer pays this charge.';
}

Map<String, dynamic> _payerKeys(String chargeTo, String typedReason, FormContext ctx, {required bool shown, required bool nameCustomer, bool nameDefaultWhenHidden = false}) {
  if (!shown) return !ctx.edit && nameDefaultWhenHidden ? {'chargeTo': ctx.defaultPayer} : {};
  // An edited row that names no payer stays that way while what it bills stays of the same kind, so the totals of
  // older RMAs do not move. Its first service amount names the payer, as in a new row.
  final write = ctx.edit ? ctx.storedChargeTo != null || ctx.firstServiceAmount || chargeTo == 'company' : nameCustomer || chargeTo == 'company';
  final reason = chargeTo != ctx.defaultPayer ? typedReason.trim() : '';
  if (!write) return reason.isEmpty ? {} : {'chargeToReason': reason};
  return {'chargeTo': chargeTo, if (reason.isNotEmpty || ctx.edit) 'chargeToReason': reason};
}

// --- Service center ----------------------------------------------------------

String centerId(Map center) => '${center['_id'] ?? center['id'] ?? ''}';

const serviceCenterKeys = ['serviceCenterSource', 'serviceCenterId', 'serviceCenterName', 'serviceCenterPhone', 'serviceCenterAddress', 'address', 'engineerName'];

BuildResult _centerDetails(CenterValue value, List<Map> centers) {
  if (value.registered) {
    final selected = centers.where((c) => centerId(c) == value.selectedId && value.selectedId.isNotEmpty).firstOrNull;
    if (selected == null) return const BuildResult.refused('Please select a registered service center.');
    final name = '${selected['name'] ?? ''}';
    final address = '${selected['address'] ?? ''}';
    return BuildResult.ok({
      'serviceCenterSource': 'registered',
      'serviceCenterId': centerId(selected),
      'serviceCenterName': name,
      'serviceCenterPhone': '${selected['phone'] ?? ''}',
      'serviceCenterAddress': address,
      'address': address,
      'engineerName': name,
    });
  }
  final name = value.name.trim();
  if (name.isEmpty) return const BuildResult.refused('Please enter the service center name.');
  return BuildResult.ok({
    'serviceCenterSource': 'manual',
    'serviceCenterName': name,
    'serviceCenterPhone': value.phone.trim(),
    'serviceCenterAddress': value.address.trim(),
    'address': value.address.trim(),
    'engineerName': name,
  });
}

/// A stored center that is no longer one of the saved [centers] is shown as typed.
CenterValue readServiceCenter(Map? details, List<Map> centers) {
  final d = details ?? const {};
  final id = _text(d['serviceCenterId']);
  final registered = id.isNotEmpty && centers.any((c) => centerId(c) == id);
  String first(String a, String b) => _text(d[a]).isNotEmpty ? _text(d[a]) : _text(d[b]);
  return CenterValue(
    registered: registered,
    selectedId: registered ? id : '',
    name: first('serviceCenterName', 'engineerName'),
    phone: _text(d['serviceCenterPhone']),
    address: first('serviceCenterAddress', 'address'),
  );
}

/// Switches to a new center. The phone and address of a saved center are not carried over: the server finds a saved
/// center by its phone, so a new name with an old phone would be stored as the old center.
CenterValue toNewServiceCenter(CenterValue value, List<Map> centers) {
  final isSaved = centers.any((c) => '${c['name'] ?? ''}'.trim().toLowerCase() == value.name.trim().toLowerCase());
  return isSaved ? CenterValue(registered: false) : CenterValue(registered: false, name: value.name, phone: value.phone, address: value.address);
}

// --- Who carries it ----------------------------------------------------------

BuildResult _carrierDetails(StatusForm f, {required bool outbound, required bool edit}) {
  final charge = amountFromInput(f.courierCharge);
  if (charge == null) return BuildResult.refused('${outbound ? 'Courier / carrying charge' : 'Return courier / carrying charge'} must be a number that is zero or more.');
  final details = <String, dynamic>{outbound ? 'dispatchMode' : 'receiveMode': f.handCarry ? 'hand_carry' : 'courier'};
  if (f.handCarry) {
    final person = f.personName.trim();
    if (person.isEmpty) return BuildResult.refused(outbound ? 'Enter the name of the person carrying the unit.' : 'Enter the name of the person who brought the unit back.');
    details['personName'] = person;
  } else {
    final docket = f.docketNumber.trim();
    details['courierName'] = f.courierName.trim();
    details['docketNumber'] = docket;
    details[outbound ? 'trackingNumber' : 'inboundDocketNumber'] = docket;
    if (edit) details['personName'] = '';
  }
  if (outbound) {
    details['outboundCourierCharge'] = charge;
  } else {
    details['inboundCourierCharge'] = charge;
    details['courierCharge'] = charge;
  }
  return BuildResult.ok(details);
}

void _readCarrier(StatusForm f, Map d, {required bool outbound}) {
  String first(String a, String b) => _text(d[a]).isNotEmpty ? _text(d[a]) : _text(d[b]);
  f.courierName = _text(d['courierName']);
  f.personName = _text(d['personName']);
  f.docketNumber = outbound ? first('docketNumber', 'trackingNumber') : first('inboundDocketNumber', 'docketNumber');
  final stored = d[outbound ? 'dispatchMode' : 'receiveMode'];
  f.handCarry = stored == 'courier' || stored == 'hand_carry' ? stored == 'hand_carry' : f.personName.isNotEmpty && f.courierName.isEmpty && f.docketNumber.isEmpty;
  f.courierCharge = _amountToInput(outbound ? d['outboundCourierCharge'] : d['inboundCourierCharge'] ?? d['courierCharge']);
}

// --- Repair lines ------------------------------------------------------------

const inHouseLineName = 'Repair';
const serviceCenterLineName = 'Service center repair';
const closingLineName = 'Parts and service';

({List<Map<String, dynamic>> lines, num total, String? error}) _buildLines(List<RepairLine> values) {
  final lines = <Map<String, dynamic>>[];
  for (final v in values) {
    final name = v.name.trim();
    if (name.isEmpty && v.cost.trim().isEmpty) continue;
    final cost = amountFromInput(v.cost);
    if (cost == null) return (lines: const [], total: 0, error: 'Each part or service cost must be a number that is zero or more.');
    if (name.isEmpty) return (lines: const [], total: 0, error: 'Enter the name of the part or service for each cost.');
    lines.add({'name': name, 'cost': cost});
  }
  return (lines: lines, total: _sum(lines.map((l) => l['cost'] as num)), error: null);
}

/// Stored lines as form rows. The billed amount wins over lines that do not add up to it: it is then shown as one line,
/// so opening and saving never changes what is billed.
List<RepairLine> _readLines(Object? stored, Object? billed, String fallbackName) {
  final lines = [for (final l in readRepairLines(stored)) (name: l.name.isEmpty ? fallbackName : l.name, cost: l.cost)];
  List<RepairLine> asTyped() => lines.isEmpty ? [RepairLine()] : [for (final l in lines) RepairLine(l.name, l.cost > 0 ? numberText(l.cost) : '')];
  if (_isBlank(billed)) return asTyped();
  final amount = roundToPaise(parseAmount(billed));
  final total = amount < 0 ? 0 : amount;
  if (_sum(lines.map((l) => l.cost)) == total) return asTyped();
  if (total > 0) return [RepairLine(lines.length == 1 ? lines.first.name : fallbackName, numberText(total))];
  return lines.isEmpty ? [RepairLine()] : [for (final l in lines) RepairLine(l.name)];
}

// --- Optional keys -----------------------------------------------------------

Map<String, dynamic> _flags(Map<String, bool> flags, bool edit) => {for (final e in flags.entries) if (e.value || edit) e.key: e.value};
Map<String, dynamic> _optional(String key, String value, bool edit) => {if (value.trim().isNotEmpty || edit) key: value.trim()};

BuildResult _handoverDetails(StatusForm f, {required bool required, required bool edit}) {
  final name = f.receivedByName.trim(), phone = f.receivedByPhone.trim(), courier = f.handoverCourier.trim(), docket = f.handoverDocket.trim();
  if (!required && name.isEmpty && phone.isEmpty && courier.isEmpty && docket.isEmpty) {
    return BuildResult.ok(edit ? {'receivedByName': '', 'receivedByPhone': '', 'handoverCourierName': '', 'handoverDocketNumber': ''} : {});
  }
  if (!f.sentByCourier) {
    if (name.isEmpty && required) return const BuildResult.refused('Enter the name of the person taking the product.');
    return BuildResult.ok({
      'handoverMode': 'person',
      'receivedByName': name,
      if (phone.isNotEmpty || edit) 'receivedByPhone': phone,
      if (edit) ...{'handoverCourierName': '', 'handoverDocketNumber': ''},
    });
  }
  if (courier.isEmpty && required) return const BuildResult.refused('Enter the courier the product is sent with.');
  return BuildResult.ok({
    'handoverMode': 'courier',
    'handoverCourierName': courier,
    if (docket.isNotEmpty || edit) 'handoverDocketNumber': docket,
    if (edit) ...{'receivedByName': '', 'receivedByPhone': ''},
  });
}

void _readHandover(StatusForm f, Map d) {
  f.receivedByName = _text(d['receivedByName']);
  f.receivedByPhone = _text(d['receivedByPhone']);
  f.handoverCourier = _text(d['handoverCourierName']);
  f.handoverDocket = _text(d['handoverDocketNumber']);
  final mode = d['handoverMode'];
  f.sentByCourier = mode == 'person' || mode == 'courier' ? mode == 'courier' : f.handoverCourier.isNotEmpty && f.receivedByName.isEmpty;
}

/// The row says who took the product. Older rows do not.
bool namesHandover(Map? d) => _text(d?['receivedByName']).isNotEmpty || _text(d?['handoverCourierName']).isNotEmpty;

// --- Amounts typed so far ----------------------------------------------------

num carrierAmount(StatusForm f) => amountFromInput(f.courierCharge) ?? 0;

/// Repair lines plus the return courier charge.
num backFromServiceAmount(StatusForm f) => roundToPaise(repairLinesTotal(f.lines) + carrierAmount(f));

/// The charges a closing form adds to the bill. Parts count unless the unit is replaced.
num closingAmount(StatusForm f, {bool? withLines}) =>
    roundToPaise(((withLines ?? !f.replaced) ? repairLinesTotal(f.lines) : 0) + (amountFromInput(f.customerPayableCharge) ?? 0) + (amountFromInput(f.otherCharges) ?? 0));

/// The customer is told an amount only when the customer pays one.
bool canInformCustomer(String chargeTo, num amount, {bool whatsAppOn = true}) => whatsAppOn && chargeTo == 'customer' && amount > 0;

String informCustomerHint(String chargeTo, num amount, {bool whatsAppOn = true}) {
  if (!whatsAppOn) return 'WhatsApp messages are switched off for your firm.';
  if (chargeTo == 'company') return 'The company bears this, so there is no amount to tell the customer.';
  return amount > 0 ? '' : 'Enter the charges first.';
}

// --- Building a row ----------------------------------------------------------

Map<String, dynamic> _closingPayer(String chargeTo, String reason, num amount, FormContext ctx) {
  // An edit gives the customer's bill its estimate back: the row must then name nobody, and the key is sent empty
  // so the server drops the old payer.
  final takenBack = ctx.storedChargeTo == 'company' || (ctx.storedChargeTo == 'customer' && ctx.storedAmount > 0);
  if (ctx.edit && amount == 0 && ctx.estimateOnBill && chargeTo == 'customer' && takenBack) {
    return {'chargeTo': '', 'chargeToReason': ctx.defaultPayer == 'customer' ? '' : reason.trim()};
  }
  return _payerKeys(chargeTo, reason, ctx, shown: amount > 0 || ctx.estimateOnBill, nameCustomer: amount > 0);
}

BuildResult _closingHandover(StatusForm f, FormContext ctx) {
  final required = !ctx.edit || ctx.handoverRequired;
  final empty = [f.receivedByName, f.receivedByPhone, f.handoverCourier, f.handoverDocket].every((t) => t.trim().isEmpty);
  return !required && empty ? const BuildResult.ok({}) : _handoverDetails(f, required: required, edit: ctx.edit);
}

BuildResult _payment(StatusForm f) {
  final details = <String, dynamic>{};
  if (f.paymentMode.isNotEmpty) details['paymentMode'] = f.paymentMode;
  if (f.paymentReference.trim().isNotEmpty) details['paymentReference'] = f.paymentReference.trim();
  if (f.amountCollectedNow.trim().isNotEmpty) {
    final amount = amountFromInput(f.amountCollectedNow);
    if (amount == null) return const BuildResult.refused('Amount collected must be a number that is zero or more.');
    details['amountCollectedNow'] = amount;
  }
  return BuildResult.ok(details);
}

BuildResult _replacementUnit(StatusForm f, FormContext ctx) {
  if (f.fromStock) {
    final unit = ctx.stock.where((s) => '${s['value']}' == f.stockId).firstOrNull;
    if (f.stockId.isEmpty || unit == null) return const BuildResult.refused('Please select a replacement unit from stock.');
    return BuildResult.ok({
      'replacementStockId': f.stockId,
      'replacements': [
        {'oldSerial': ctx.serialNumber, 'newSerial': '${unit['serial'] ?? ''}'},
      ],
    });
  }
  final serial = f.newSerial.trim();
  if (serial.isEmpty) return !ctx.edit || ctx.newSerialRequired ? const BuildResult.refused('Please enter the new serial number.') : const BuildResult.ok({});
  if (serial == ctx.serialNumber.trim()) return const BuildResult.refused('The replacement unit cannot have the same serial number as the unit it replaces.');
  return BuildResult.ok({
    'replacements': [
      {'oldSerial': ctx.serialNumber, 'newSerial': serial},
    ],
  });
}

/// Which parts of a closing form an edit shows. A new row has the parts of its own status.
class EntryShows {
  const EntryShows({this.lines = false, this.payableCharge = false, this.otherCharges = false, this.handoverNotes = false});
  final bool lines, payableCharge, otherCharges, handoverNotes;
}

BuildResult _closing(StatusForm f, String chargeTo, FormContext ctx, {required bool replacement, required bool closedAsReplaced, required bool withLines, required bool withOther, required bool withNotes}) {
  var unit = const BuildResult.ok({});
  if (replacement) {
    unit = _replacementUnit(f, ctx);
    if (!unit.ok) return unit;
  }
  // The checks of the two website forms run in this order.
  const payableError = BuildResult.refused('Payable charge must be a number that is zero or more.');
  final payable = amountFromInput(f.customerPayableCharge);
  if (replacement && payable == null) return payableError;
  final lines = _buildLines(withLines ? f.lines : const []);
  if (lines.error != null) return BuildResult.refused(lines.error!);
  if (payable == null) return payableError;
  final other = withOther ? amountFromInput(f.otherCharges) : 0;
  if (other == null) return const BuildResult.refused('Other charges must be a number that is zero or more.');

  final amount = roundToPaise(lines.total + payable + other);
  if (amount > 0 || ctx.estimateOnBill) {
    final error = _whoPaysError(chargeTo, f.payerReason, ctx);
    if (error != null) return BuildResult.refused(error);
  }
  final handover = _closingHandover(f, ctx);
  if (!handover.ok) return handover;
  final payment = ctx.edit ? const BuildResult.ok({}) : _payment(f);
  if (!payment.ok) return payment;
  final chargeNotes = f.chargeNotes.trim();
  return BuildResult.ok({
    if (withNotes) 'handoverNotes': f.handoverNotes.trim(),
    if (!replacement) 'resolution': 'repaired' else if (closedAsReplaced) 'resolution': 'replaced',
    if (withLines) ...{'partsAndServices': lines.lines, 'totalAmount': lines.total},
    if (replacement || payable > 0) 'customerPayableCharge': payable,
    if (replacement || chargeNotes.isNotEmpty) 'chargeNotes': chargeNotes,
    if (withOther) 'otherCharges': other,
    ...unit.details!,
    ..._closingPayer(chargeTo, f.payerReason, amount, ctx),
    ...handover.details!,
    ...payment.details!,
  });
}

/// The details of a history row for [status], or what is still missing. [chargeTo] is who pays as shown on the form.
/// [shows] is given by the entry editor only.
BuildResult buildStatusDetails(String status, StatusForm f, String chargeTo, FormContext ctx, {EntryShows? shows, bool closedAsReplaced = false}) {
  switch (status) {
    case 'gone_for_service':
      final center = ctx.keepCenter != null ? BuildResult.ok({...ctx.keepCenter!}) : _centerDetails(f.center, ctx.centers);
      if (!center.ok) return center;
      final carrier = _carrierDetails(f, outbound: true, edit: ctx.edit);
      if (!carrier.ok) return carrier;
      final shown = carrierAmount(f) > 0;
      if (shown) {
        final error = _whoPaysError(chargeTo, f.payerReason, ctx);
        if (error != null) return BuildResult.refused(error);
      }
      return BuildResult.ok({
        ...center.details!,
        ...carrier.details!,
        ..._payerKeys(chargeTo, f.payerReason, ctx, shown: shown, nameCustomer: true, nameDefaultWhenHidden: true),
      });

    case 'in_house_repair':
      final engineer = f.engineerName.trim();
      if (engineer.isEmpty) return const BuildResult.refused('Enter the name of the engineer who is repairing the unit.');
      final lines = _buildLines(f.lines);
      if (lines.error != null) return BuildResult.refused(lines.error!);
      final error = _whoPaysError(chargeTo, f.payerReason, ctx);
      if (error != null) return BuildResult.refused(error);
      return BuildResult.ok({
        'engineerName': engineer,
        'partsAndServices': lines.lines,
        'repairCharge': lines.total,
        ..._payerKeys(chargeTo, f.payerReason, ctx, shown: true, nameCustomer: true),
        ..._flags({'waterDamage': f.waterDamage, 'physicalDamage': f.physicalDamage}, ctx.edit),
        ..._optional('notes', f.notes, ctx.edit),
      });

    case 'back_from_service':
      final carrier = _carrierDetails(f, outbound: false, edit: ctx.edit);
      if (!carrier.ok) return carrier;
      final lines = _buildLines(f.lines);
      if (lines.error != null) return BuildResult.refused(lines.error!);
      final error = _whoPaysError(chargeTo, f.payerReason, ctx);
      if (error != null) return BuildResult.refused(error);
      final amount = roundToPaise(lines.total + carrierAmount(f));
      return BuildResult.ok({
        ...carrier.details!,
        'partsAndServices': lines.lines,
        'serviceChargeOnReturn': lines.total,
        'repairCost': lines.total,
        if (f.billDetails.trim().isNotEmpty) 'billDetails': f.billDetails.trim(),
        if (f.finalEstimate.trim().isNotEmpty) 'finalEstimate': f.finalEstimate.trim(),
        ..._payerKeys(chargeTo, f.payerReason, ctx, shown: true, nameCustomer: true),
        ..._flags({'informCustomer': f.informCustomer && canInformCustomer(chargeTo, amount)}, ctx.edit),
        ..._flags({'waterDamage': f.waterDamage, 'physicalDamage': f.physicalDamage}, ctx.edit),
      });

    case 'closed':
      if (f.replaced && !ctx.edit) {
        return _closing(f, chargeTo, ctx, replacement: true, closedAsReplaced: true, withLines: false, withOther: false, withNotes: true);
      }
      return _closing(f, chargeTo, ctx, replacement: false, closedAsReplaced: false, withLines: true, withOther: shows?.otherCharges ?? false, withNotes: true);

    case 'same_day_replacement':
      return _closing(f, chargeTo, ctx,
          replacement: true, closedAsReplaced: closedAsReplaced, withLines: shows?.lines ?? false, withOther: shows?.otherCharges ?? false, withNotes: shows?.handoverNotes ?? false);

    case 'rejected_for_service':
      final reason = f.reason.trim();
      if (reason.isEmpty) return const BuildResult.refused('Give the reason the unit is rejected.');
      final handover = _handoverDetails(f, required: false, edit: ctx.edit);
      return handover.ok ? BuildResult.ok({'reason': reason, ...handover.details!}) : handover;

    default:
      return const BuildResult.ok({});
  }
}

/// The charge keys of a closing form while it is typed, unchecked, for the bill the server works out.
/// Gives the status the entry will have as well: a close recorded as "replaced" is stored as a replacement.
({String status, Map<String, dynamic> details}) closingPreview(String status, StatusForm f, String chargeTo, FormContext ctx) {
  final replaced = status == 'same_day_replacement' || f.replaced;
  // The payable charge is typed with a replacement only.
  final payable = replaced ? amountFromInput(f.customerPayableCharge) ?? 0 : 0;
  final total = replaced ? 0 : repairLinesTotal(f.lines);
  return (
    status: replaced ? 'same_day_replacement' : 'closed',
    details: {
      if (replaced) 'customerPayableCharge': payable else 'totalAmount': total,
      ..._closingPayer(chargeTo, f.payerReason, roundToPaise(total + payable), ctx),
    },
  );
}

/// Adds the details staff named themselves. Used for a new row; an edit has its own rules.
BuildResult withCustomDetails(String status, Map<String, dynamic> details, List<CustomField> custom) {
  final next = {...details};
  final named = <String>{};
  for (final field in custom) {
    final key = field.key.trim();
    if (key.isEmpty) continue;
    if (_ownedKeys(status).contains(key) || _isKeptAsStored(key, null)) return BuildResult.refused('"$key" cannot be used as the name of a custom detail. Use another name.');
    if (!named.add(key)) return BuildResult.refused('There are two custom details named "$key". Use another name for one of them.');
    next[key] = field.value;
  }
  return BuildResult.ok(next);
}

// --- Carrying details forward from the unit's last trip ----------------------

List<Map> _liveRowsOfUnit(List<Map> statusUpdates, String serialNumber) {
  final target = serialOf(serialNumber);
  if (target.isEmpty) return const [];
  final rows = <({Map update, int index, int time})>[
    for (var i = 0; i < statusUpdates.length; i++)
      if (isLiveUpdate(statusUpdates[i]) && serialOf((statusUpdates[i]['details'] as Map?)?['item']) == target)
        (update: statusUpdates[i], index: i, time: timeOf(statusUpdates[i]['updatedAt'])),
  ]..sort((a, b) => a.time != b.time ? a.time.compareTo(b.time) : a.index.compareTo(b.index));
  return [for (final r in rows) r.update];
}

Map _details(Map update) => update['details'] is Map ? update['details'] as Map : const {};

/// A row that only records that a transport challan receive was reversed says nothing about the dispatch.
bool _isDispatch(Map update) => update['status'] == 'gone_for_service' && !_details(update).containsKey('reversalOfReceiveAt') && !_details(update).containsKey('reversalReason');

/// What carried over from the unit's last trip: everything, only the carrier (that trip is billed on its own), or nothing.
enum CarriedForward { nothing, carrierOnly, all }

/// Fills a new "gone for service" form from the unit's last dispatch. Gives that row's details, for the service center.
({Map? details, CarriedForward carried}) prefillOutbound(StatusForm form, List<Map> statusUpdates, String serialNumber) {
  final rows = _liveRowsOfUnit(statusUpdates, serialNumber);
  final last = rows.lastIndexWhere(_isDispatch);
  if (last < 0) return (details: null, carried: CarriedForward.nothing);
  final details = _details(rows[last]);
  final billedOnItsOwn = !_isBlank(details['requestedStatus']) && rows.skip(last + 1).any((u) => u['status'] == 'back_from_service');
  _readCarrier(form, details, outbound: true);
  if (billedOnItsOwn) {
    form.docketNumber = '';
    form.courierCharge = '';
  }
  return (details: details, carried: billedOnItsOwn ? CarriedForward.carrierOnly : CarriedForward.all);
}

/// Fills a new "back from service" form from the unit's last return, by the same rule.
CarriedForward prefillInbound(StatusForm form, List<Map> statusUpdates, String serialNumber) {
  final rows = _liveRowsOfUnit(statusUpdates, serialNumber);
  final last = rows.lastIndexWhere((u) => u['status'] == 'back_from_service');
  if (last < 0) return CarriedForward.nothing;
  final details = _details(rows[last]);
  final billedOnItsOwn = !_isBlank(details['requestedStatus']) && rows.skip(last + 1).any(_isDispatch);
  _readCarrier(form, details, outbound: false);
  if (billedOnItsOwn) {
    form.docketNumber = '';
    form.courierCharge = '';
    return CarriedForward.carrierOnly;
  }
  form.lines = _readLines(details['partsAndServices'], details['serviceChargeOnReturn'] ?? details['repairCost'], serviceCenterLineName);
  return CarriedForward.all;
}

// --- Editing a stored row ----------------------------------------------------

const _payerKeyNames = ['chargeTo', 'chargeToReason'];
const _damageKeys = ['waterDamage', 'physicalDamage'];
const _handoverKeyNames = ['handoverMode', 'receivedByName', 'receivedByPhone', 'handoverCourierName', 'handoverDocketNumber'];
const _paymentKeyNames = ['amountCollectedNow', 'paymentMode', 'paymentReference'];
const _closingKeys = [
  'handoverNotes', 'resolution', 'partsAndServices', 'totalAmount', 'customerPayableCharge', 'otherCharges', 'chargeNotes', //
  'replacementStockId', 'replacements', ..._payerKeyNames, ..._handoverKeyNames,
];

const Map<String, List<String>> _formKeys = {
  'gone_for_service': [
    ...serviceCenterKeys, 'dispatchMode', 'courierName', 'docketNumber', 'trackingNumber', 'personName', 'outboundCourierCharge', ..._payerKeyNames, //
  ],
  // The center of an old in-house row is edited as a center, or kept: never as loose text.
  'in_house_repair': ['engineerName', 'partsAndServices', 'repairCharge', ..._payerKeyNames, ..._damageKeys, 'notes', ...serviceCenterKeys],
  'back_from_service': [
    'receiveMode', 'courierName', 'inboundDocketNumber', 'docketNumber', 'personName', 'inboundCourierCharge', 'courierCharge', 'partsAndServices', //
    'serviceChargeOnReturn', 'repairCost', 'billDetails', 'finalEstimate', ..._payerKeyNames, 'informCustomer', ..._damageKeys,
  ],
  'closed': _closingKeys,
  'same_day_replacement': _closingKeys,
  'rejected_for_service': ['reason', ..._handoverKeyNames],
};

List<String> _ownedKeys(String kind) => _formKeys[kind] ?? const [];

/// Written by the server or by a transport challan, not by staff: never shown as a detail to edit.
const _serverKeys = {
  'item', 'from', 'to', 'requestedStatus', 'approvalOtp', 'challanUrl', 'changes', 'reversed', 'voided', 'reversedAt', 'reversalReason', //
  'reversedByUserId', 'reversalOfReceiveAt', 'chargeSource', 'challanNumber', 'batchTotalCourierCharge', 'batchItemCount', 'carriedFromUpdateId',
  'takenOffChallanNumber', 'stockRecordId', 'undoOfUpdateId', 'serviceCenterAction', 'awaitingServiceCenterReturn', 'customerHandedOver', 'closedAsReplaced',
};

/// The keys the server puts back when an edit leaves them out. One of them that is taken off the row is sent empty.
const _keptWhenLeftOut = {
  'partsAndServices', 'repairCharge', 'totalAmount', 'chargeTo', 'chargeToReason', 'informCustomer', 'dispatchMode', 'receiveMode', 'personName', //
  'handoverMode', 'receivedByName', 'receivedByPhone', 'handoverCourierName', 'handoverDocketNumber', 'waterDamage', 'physicalDamage', 'notes',
};

/// Details the form does not show. They are sent back exactly as stored.
bool _isKeptAsStored(String key, Object? value) =>
    _serverKeys.contains(key) || _paymentKeyNames.contains(key) || key == 'replacementStockId' || RegExp(r'^\d+$').hasMatch(key) || value is List || value is Map;

/// A history row as the editor opened it.
class OpenedEntry {
  OpenedEntry._({required this.status, required this.kind, required this.serial, required this.stored, required this.unit, required this.opening, required this.hasCenter, required this.shows, required this.estimateOnBill});

  final String status;

  /// The form it is edited in: one of the statuses, or "other". A close where the unit was replaced has the form of a replacement.
  final String kind;
  final String serial;
  final Map<String, dynamic> stored;
  final Map? unit;
  final StatusForm opening;

  /// An in-house repair saved by an older version names a service center.
  final bool hasCenter;
  final EntryShows shows;

  /// Without this row the customer would be billed the estimate from intake. Worked out by the server.
  final bool estimateOnBill;

  bool get isClosing => kind == 'closed' || kind == 'same_day_replacement';
  bool get findsDamage => kind == 'in_house_repair' || kind == 'back_from_service';
  late final num storedAmount = entryAmount(this, opening);
}

/// Whether the server has to be asked about the estimate from intake before this row can be edited.
bool isClosingEntry(Map update) => const {'closed', 'same_day_replacement'}.contains(update['status']);

/// The serial of the unit a row is about.
String entrySerial(Map update) {
  final d = _details(update);
  final replacements = d['replacements'];
  final first = replacements is List && replacements.isNotEmpty ? replacements.first : null;
  return _plain((_isBlank(d['item']) ? (first is Map ? first['oldSerial'] : null) : d['item']) ?? '').trim();
}

Map? findUnit(Map service, String serialNumber) {
  final target = serialOf(serialNumber);
  if (target.isEmpty) return null;
  for (final p in (service['servicedProducts'] as List? ?? const []).whereType<Map>()) {
    for (final it in (p['items'] as List? ?? const []).whereType<Map>()) {
      if (serialOf(it['serialNumber']) == target) return it;
    }
  }
  return null;
}

/// Second copies an older version wrote next to a value: changing the value changes the copy. Copy -> the key it repeats.
Map<String, String> _copiesIn(String kind, Map<String, dynamic> stored) {
  final copies = <String, String>{};
  if (kind == 'rejected_for_service') {
    for (final key in const ['notes', 'remarks']) {
      if (stored.containsKey(key) && (_isBlank(stored['reason']) || _sameText(stored[key], stored['reason']))) copies[key] = 'reason';
    }
    return copies;
  }
  final closes = kind == 'closed' || kind == 'same_day_replacement';
  for (final key in const ['notes', 'remarks']) {
    final original = [if (closes) ...['handoverNotes', 'chargeNotes'], if (key == 'remarks') 'notes'].where((o) => _sameText(stored[key], stored[o])).firstOrNull;
    if (original != null) copies[key] = original;
  }
  final billed = kind == 'closed' ? 'totalAmount' : (kind == 'same_day_replacement' ? 'customerPayableCharge' : null);
  if (billed != null && stored.containsKey('repairCost') && stored.containsKey(billed) && parseAmount(stored['repairCost']) == parseAmount(stored[billed])) copies['repairCost'] = billed;
  return copies;
}

/// Reads a history row for the editor. [service] is the RMA as the server has it now.
OpenedEntry openEntry(Map service, Map update, List<Map> centers, {bool estimateOnBill = false}) {
  final stored = Map<String, dynamic>.from(_details(update));
  final status = '${update['status'] ?? ''}';
  final replacements = stored['replacements'];
  final wasReplaced = stored['resolution'] == 'replaced' || (replacements is List && replacements.isNotEmpty);
  final kind = status == 'closed' && wasReplaced ? 'same_day_replacement' : (_formKeys.containsKey(status) ? status : 'other');

  final f = StatusForm()..payerReason = _text(stored['chargeToReason']);
  final copies = _copiesIn(kind, stored);
  final owned = _ownedKeys(kind);
  f.custom = [
    for (final e in stored.entries)
      if (!owned.contains(e.key) && !copies.containsKey(e.key) && !_isKeptAsStored(e.key, e.value)) CustomField(e.key, e.value == null ? '' : _plain(e.value), storedKey: e.key),
  ];

  var showsLines = false, showsNotes = false;
  final isClosing = kind == 'closed' || kind == 'same_day_replacement';
  switch (kind) {
    case 'gone_for_service':
      f.center = readServiceCenter(stored, centers);
      _readCarrier(f, stored, outbound: true);
    case 'in_house_repair':
      showsLines = true;
      f.center = readServiceCenter(stored, centers);
      f.engineerName = _text(stored['engineerName']).isNotEmpty ? _text(stored['engineerName']) : _text(stored['serviceCenterName']);
      f.lines = _readLines(stored['partsAndServices'], stored['repairCharge'], inHouseLineName);
      f.notes = _text(stored['notes']);
    case 'back_from_service':
      showsLines = true;
      _readCarrier(f, stored, outbound: false);
      f.lines = _readLines(stored['partsAndServices'], stored['serviceChargeOnReturn'] ?? stored['repairCost'], serviceCenterLineName);
      f.billDetails = _text(stored['billDetails']);
      f.finalEstimate = _text(stored['finalEstimate']);
      f.informCustomer = isFlagSet(stored['informCustomer']);
    case 'closed' || 'same_day_replacement':
      showsLines = kind == 'closed' || parseAmount(stored['totalAmount']) > 0 || readRepairLines(stored['partsAndServices']).isNotEmpty;
      if (showsLines) f.lines = _readLines(stored['partsAndServices'], stored['totalAmount'], closingLineName);
      if (kind == 'same_day_replacement') {
        final first = replacements is List && replacements.isNotEmpty ? replacements.first : null;
        f.newSerial = _text(first is Map ? first['newSerial'] : null);
      }
      f.customerPayableCharge = _amountToInput(stored['customerPayableCharge']);
      f.chargeNotes = _text(stored['chargeNotes']);
      f.otherCharges = _amountToInput(stored['otherCharges']);
      showsNotes = kind == 'closed' || stored['resolution'] == 'replaced' || stored.containsKey('handoverNotes');
      f.handoverNotes = showsNotes ? _text(stored['handoverNotes']) : '';
      _readHandover(f, stored);
    case 'rejected_for_service':
      f.reason = [stored['reason'], stored['notes'], stored['remarks']].map(_text).firstWhere((t) => t.isNotEmpty, orElse: () => '');
      _readHandover(f, stored);
  }
  if (kind == 'in_house_repair' || kind == 'back_from_service') {
    f.waterDamage = isFlagSet(stored['waterDamage']);
    f.physicalDamage = isFlagSet(stored['physicalDamage']);
  }

  final serial = entrySerial(update);
  return OpenedEntry._(
    status: status,
    kind: kind,
    serial: serial,
    stored: stored,
    unit: findUnit(service, serial),
    opening: f,
    hasCenter: kind == 'in_house_repair' && const ['serviceCenterId', 'serviceCenterName', 'serviceCenterPhone', 'serviceCenterAddress', 'address'].any((k) => !_isBlank(stored[k])),
    shows: EntryShows(
      lines: showsLines,
      payableCharge: kind == 'same_day_replacement' || (kind == 'closed' && (f.customerPayableCharge.isNotEmpty || f.chargeNotes.isNotEmpty)),
      otherCharges: f.otherCharges.isNotEmpty,
      handoverNotes: showsNotes,
    ),
    estimateOnBill: isClosing && estimateOnBill,
  );
}

/// What the entry bills by itself, as typed so far.
num entryAmount(OpenedEntry opened, StatusForm f) => switch (opened.kind) {
      'gone_for_service' => carrierAmount(f),
      'in_house_repair' => repairLinesTotal(f.lines),
      'back_from_service' => backFromServiceAmount(f),
      'closed' || 'same_day_replacement' => closingAmount(f, withLines: opened.shows.lines),
      _ => 0,
    };

/// The part of it that stands in place of the estimate from intake: without courier and other charges.
num _serviceAmount(OpenedEntry opened, StatusForm f) => switch (opened.kind) {
      'in_house_repair' || 'back_from_service' => repairLinesTotal(f.lines),
      'closed' || 'same_day_replacement' => roundToPaise((opened.shows.lines ? repairLinesTotal(f.lines) : 0) + (amountFromInput(f.customerPayableCharge) ?? 0)),
      _ => 0,
    };

class EntryPayer {
  const EntryPayer({required this.ctx, required this.chargeTo, required this.hint, required this.asked, required this.reasonRequired});
  final FormContext ctx;
  final String chargeTo;
  final String hint;

  /// The choice is on screen.
  final bool asked;
  final bool reasonRequired;
}

/// Who pays for the entry, as the form stands now. Until staff pick, the payer the row names stays, but one that was
/// only the suggestion follows it; a row that names nobody is billed to the customer, except for its first amount.
EntryPayer payerOfEntry(OpenedEntry opened, StatusForm f, {List<Map> centers = const []}) {
  String suggested(StatusForm with_) => defaultChargeTo(opened.findsDamage ? unitWithDamage(opened.unit, with_) : opened.unit);
  final defaultPayer = suggested(f);
  final stored = readChargeTo(opened.stored['chargeTo']);
  final amount = entryAmount(opened, f);

  final String chargeTo;
  if (f.payer != null) {
    chargeTo = f.payer!;
  } else if (stored != null) {
    chargeTo = stored == suggested(opened.opening) && opened.opening.payerReason.isEmpty ? defaultPayer : stored;
  } else {
    chargeTo = opened.storedAmount == 0 && amount > 0 ? defaultPayer : 'customer';
  }

  final ctx = FormContext(
    edit: true,
    defaultPayer: defaultPayer,
    storedChargeTo: stored,
    firstServiceAmount: _serviceAmount(opened, opened.opening) == 0 && _serviceAmount(opened, f) > 0,
    centers: centers,
    keepCenter: opened.kind == 'gone_for_service' && f.center.sameAs(opened.opening.center) ? _pick(opened.stored, serviceCenterKeys) : null,
    serialNumber: opened.serial,
    estimateOnBill: opened.estimateOnBill,
    storedAmount: opened.storedAmount,
    handoverRequired: namesHandover(opened.stored),
    newSerialRequired: opened.opening.newSerial.isNotEmpty,
  );
  return EntryPayer(
    ctx: ctx,
    chargeTo: chargeTo,
    hint: whoPaysHint(opened.findsDamage ? unitWithDamage(opened.unit, f) : opened.unit),
    asked: opened.kind == 'gone_for_service' ? carrierAmount(f) > 0 : opened.findsDamage || (opened.isClosing && (amount > 0 || opened.estimateOnBill)),
    reasonRequired: whoPaysReasonRequired(chargeTo, ctx),
  );
}

Map<String, dynamic> _pick(Map<String, dynamic> from, List<String> keys) => {for (final k in keys) if (from.containsKey(k)) k: from[k]};

/// The service center block of an old in-house row: as stored, as picked now, or off the row when its name was cleared.
BuildResult _inHouseCenter(OpenedEntry opened, StatusForm f, List<Map> centers) {
  final before = opened.opening;
  if (!opened.hasCenter || f.center.sameAs(before.center)) return BuildResult.ok(_pick(opened.stored, serviceCenterKeys.where((k) => k != 'engineerName').toList()));
  if (!f.center.registered && f.center.name.trim().isEmpty) return const BuildResult.ok({});
  final center = _centerDetails(f.center, centers);
  if (!center.ok) return center;
  final keys = {...center.details!};
  final centerName = keys.remove('engineerName');
  // The older app has one name for both: while it was not changed here it follows the center.
  if (_sameText(before.engineerName, before.center.name) && f.engineerName == before.engineerName) keys['engineerName'] = centerName;
  return BuildResult.ok(keys);
}

const _fallbackLineNames = {
  'in_house_repair': inHouseLineName,
  'back_from_service': serviceCenterLineName,
  'closed': closingLineName,
  'same_day_replacement': closingLineName,
};

/// The whole details object to save, or what is wrong with what was typed. Everything the form does not show is sent
/// back as it was stored, because the server replaces the whole object.
BuildResult buildEntryDetails(OpenedEntry opened, StatusForm f, List<Map> centers) {
  final stored = opened.stored;
  final kind = opened.kind;
  final payer = payerOfEntry(opened, f, centers: centers);
  final built = buildStatusDetails(kind, f, payer.chargeTo, payer.ctx, shows: opened.shows, closedAsReplaced: stored['resolution'] == 'replaced');
  if (!built.ok) return built;
  final details = {...built.details!};
  if (kind == 'in_house_repair') {
    final center = _inHouseCenter(opened, f, centers);
    if (!center.ok) return center;
    details.addAll(center.details!);
  }

  // Take out what would make an old row say more than it did, without anything being typed. The editor shows an amount
  // without lines as one line: under that stand-in name it is not stored as a part.
  final lines = details['partsAndServices'];
  if (lines is List && lines.length == 1 && lines.first['name'] == _fallbackLineNames[kind] && readRepairLines(stored['partsAndServices']).isEmpty) details.remove('partsAndServices');
  if (kind == 'closed' && !stored.containsKey('resolution')) details.remove('resolution');
  for (final (mode, docket) in const [('dispatchMode', 'docketNumber'), ('receiveMode', 'inboundDocketNumber')]) {
    if (!stored.containsKey(mode) && details[mode] == 'courier' && _isBlank(details['courierName']) && _isBlank(details[docket])) details.remove(mode);
  }
  details.removeWhere((key, value) => !stored.containsKey(key) && (value == '' || value == false || (value is List && value.isEmpty)));

  // The reason is only asked for against the suggestion. When the suggestion has come to agree with the row since, the
  // reason that was given then is still the row's.
  if (details.containsKey('chargeTo') && details['chargeTo'] == stored['chargeTo'] && details['chargeToReason'] == '' && f.payerReason == opened.opening.payerReason && stored.containsKey('chargeToReason')) {
    details['chargeToReason'] = stored['chargeToReason'];
  }

  // An old row can name more than one replaced unit, or none: the others are kept.
  final storedReplacements = stored['replacements'];
  if (storedReplacements is List) {
    if (!details.containsKey('replacements')) {
      details['replacements'] = storedReplacements;
    } else if (storedReplacements.length > 1) {
      details['replacements'] = [...details['replacements'] as List, ...storedReplacements.skip(1)];
    }
  }

  final owned = _ownedKeys(kind);
  final copies = _copiesIn(kind, stored);
  for (final e in stored.entries) {
    if (!details.containsKey(e.key) && !owned.contains(e.key) && !copies.containsKey(e.key) && _isKeptAsStored(e.key, e.value)) details[e.key] = e.value;
  }
  if (stored.containsKey('replacementStockId')) details['replacementStockId'] = stored['replacementStockId'];

  final named = <String>{};
  for (final field in f.custom) {
    final key = field.key.trim();
    if (key.isEmpty) continue;
    final isNew = key != field.storedKey;
    if (isNew && (owned.contains(key) || copies.containsKey(key) || _isKeptAsStored(key, null))) {
      return BuildResult.refused('"$key" cannot be used as the name of a custom detail. Use another name.');
    }
    if (!named.add(key)) return BuildResult.refused('There are two custom details named "$key". Use another name for one of them.');
    final untouched = !isNew && field.value == (stored[key] == null ? '' : _plain(stored[key]));
    details[key] = untouched ? stored[key] : field.value;
  }
  for (final field in opened.opening.custom) {
    final key = field.storedKey!;
    if (!named.contains(key) && _keptWhenLeftOut.contains(key)) details[key] = '';
  }
  copies.forEach((copy, original) {
    final value = details[original];
    if (!_isBlank(value)) {
      details[copy] = value;
    } else if (_keptWhenLeftOut.contains(copy)) {
      details[copy] = '';
    }
  });
  return BuildResult.ok(details);
}
