// The serial purchase-date anchor (GET /api/serial-anchors, API_REFERENCE.md "serial purchase-date anchor").
//
// One purchase date per serial: the date typed at the first registration is reused on every later RMA or
// on-site job, a replacement inherits the date of the unit it replaced, and only a firm admin can correct it.
// The server decides everything; this file only reads the answer. Every field is optional so an older or
// newer server never breaks parsing, and `mode` off/shadow behaves exactly like before (nothing is locked).

import 'package:intl/intl.dart';

import 'api_client.dart';
import 'serial_history.dart' show dayOf;

/// Today's calendar day in India (Asia/Kolkata, UTC+05:30, no daylight saving) as a UTC-midnight date.
/// The server judges "not in the future" by the IST day, so the app must not use the device's own day.
DateTime istToday({DateTime? now}) {
  final ist = (now ?? DateTime.now()).toUtc().add(const Duration(hours: 5, minutes: 30));
  return DateTime.utc(ist.year, ist.month, ist.day);
}

/// The `grandfathered` block of an anchor view: the serial kept a longer cover from before the switch.
class GrandfatheredInfo {
  const GrandfatheredInfo({this.firstRegistrationDate, this.keptDate, this.keptCoveredThrough, this.monthsLost, this.firstJobCode = '', this.keptJobCode = '', this.reviewed});

  final DateTime? firstRegistrationDate;
  final DateTime? keptDate;
  final DateTime? keptCoveredThrough;
  final int? monthsLost;
  final String firstJobCode;
  final String keptJobCode;

  /// True/false when the server says; null when it does not (then no review action is offered).
  final bool? reviewed;

  static GrandfatheredInfo? fromJson(Object? json) {
    if (json is! Map) return null;
    String str(Object? v) => v == null ? '' : '$v'.trim();
    final lost = json['monthsLost'];
    final reviewed = json['reviewed'];
    return GrandfatheredInfo(
      firstRegistrationDate: dayOf(json['firstRegistrationDate']),
      keptDate: dayOf(json['keptDate']),
      keptCoveredThrough: dayOf(json['keptCoveredThrough']),
      monthsLost: lost is num ? lost.toInt() : null,
      firstJobCode: str(json['firstJobCode']),
      keptJobCode: str(json['keptJobCode']),
      reviewed: reviewed is bool ? reviewed : (reviewed is Map ? true : null),
    );
  }

  /// "Longer cover kept: first registered on 2 Mar 2024, cover kept from 20 Nov 2024".
  String get label {
    String f(DateTime d) => DateFormat('d MMM yyyy').format(d);
    final first = firstRegistrationDate, kept = keptDate;
    if (first != null && kept != null) return 'Longer cover kept: first registered on ${f(first)}, cover kept from ${f(kept)}';
    if (kept != null) return 'Longer cover kept: cover kept from ${f(kept)}';
    return 'Longer cover kept from before the switch';
  }
}

class SerialAnchor {
  const SerialAnchor({
    this.serial = '',
    this.mode = 'off',
    this.state = 'none',
    this.kind,
    this.purchaseDate,
    this.locked = false,
    this.lockedReason,
    this.label = '',
    this.origin,
    this.rootSerial = '',
    this.rootFirstRegisteredOn,
    this.rootFirstJobCode = '',
    this.chain = const [],
    this.canEditOnThisJob = false,
    this.canCorrect = false,
    this.correctOn = '',
    this.version,
    this.registeredFor = '',
    this.grandfathered,
  });

  final String serial;

  /// `off` | `shadow` | `on`. Only `on` enforces anything.
  final String mode;

  /// `none` | `anchored` | `undated` | `placeholder` | `collision`.
  final String state;

  /// `root` | `replacement` | null.
  final String? kind;

  /// The anchored purchase date as a UTC calendar day.
  final DateTime? purchaseDate;
  final bool locked;

  /// `first_registration` | `inherited` | `corrected` | `direct_sale` | `grandfathered` | null.
  final String? lockedReason;

  /// Where the date comes from, in words ("Inherited from serial A1001 via B2002").
  final String label;
  final String? origin;
  final String rootSerial;
  final DateTime? rootFirstRegisteredOn;
  final String rootFirstJobCode;

  /// Serials from the original unit down to this one.
  final List<String> chain;

  /// The first job of the serial may still fix its date.
  final bool canEditOnThisJob;

  /// The serial kept a longer cover from before the switch.
  bool get isGrandfathered => lockedReason == 'grandfathered' || grandfathered != null;

  /// A firm admin may mark the kept cover as reviewed: only when the server says it is not reviewed yet.
  bool get canReviewGrandfathered => canCorrect && grandfathered != null && grandfathered!.reviewed == false;

  /// The caller is a firm admin and this serial is a root.
  final bool canCorrect;

  /// The serial a correction must be made on.
  final String correctOn;
  final int? version;

  /// For a `collision`: the brand the serial was first registered for.
  final String registeredFor;

  /// Set when the serial kept a longer cover at migration (D18). Absent on older servers.
  final GrandfatheredInfo? grandfathered;

  factory SerialAnchor.fromJson(Object? json) {
    if (json is! Map) return const SerialAnchor();
    String str(Object? v) => v == null ? '' : '$v'.trim();
    final root = json['root'];
    final rawChain = json['chain'];
    final version = json['version'];
    final rootMap = root is Map ? root : const {};
    final firstJob = rootMap['firstJob'];
    return SerialAnchor(
      serial: str(json['serial']),
      mode: const {'off', 'shadow', 'on'}.contains(str(json['mode'])) ? str(json['mode']) : 'off',
      state: str(json['state']).isEmpty ? 'none' : str(json['state']),
      kind: json['kind'] == null ? null : str(json['kind']),
      purchaseDate: dayOf(json['purchaseDate']),
      locked: json['locked'] == true,
      lockedReason: json['lockedReason'] == null ? null : str(json['lockedReason']),
      label: str(json['label']),
      origin: json['origin'] == null ? null : str(json['origin']),
      rootSerial: str(rootMap['serial']),
      rootFirstRegisteredOn: dayOf(rootMap['firstRegisteredOn']),
      rootFirstJobCode: firstJob is Map ? str(firstJob['code']) : '',
      chain: rawChain is List ? [for (final c in rawChain) if (str(c).isNotEmpty) str(c)] : const [],
      canEditOnThisJob: json['canEditOnThisJob'] == true,
      canCorrect: json['canCorrect'] == true,
      correctOn: str(json['correctOn']),
      version: version is num ? version.toInt() : null,
      registeredFor: str(json['registeredFor']),
      grandfathered: GrandfatheredInfo.fromJson(json['grandfathered']),
    );
  }

  /// The firm has the anchor switched on: the rules below apply. Off and shadow behave as before.
  bool get enforced => mode == 'on';

  /// A real serial with no date yet: staff must type one (there is no "unknown" or "no invoice").
  bool get requiresDate => enforced && (state == 'none' || state == 'undated');

  /// The date is fixed by the server and shown read-only. Not so on the serial's own first job.
  bool get readOnly => enforced && locked && purchaseDate != null && !canEditOnThisJob;

  /// The serial has a date but this job may still fix it (the serial's only, open job).
  bool get editableAnchored => enforced && state == 'anchored' && canEditOnThisJob;

  /// "No invoice" / "unknown" must not be offered for this serial.
  bool get dateMandatory => requiresDate || readOnly || editableAnchored;

  /// "Fixed" vs "inherited" in a few words, for the small caption under the date.
  String get originCaption {
    if (isGrandfathered) return grandfathered?.label ?? (label.isNotEmpty ? label : 'Longer cover kept from before the switch');
    if (label.isNotEmpty) return label;
    switch (lockedReason ?? origin) {
      case 'inherited':
        return 'Inherited from the unit this one replaced';
      case 'anchored':
      case 'first_registration':
        return 'Date from this serial\'s first registration';
      default:
        return '';
    }
  }

  /// "A1001 → B2002 → C3003", only when there is more than one unit.
  String get chainText => chain.length > 1 ? chain.join(' → ') : '';
}

/// Asks the server about [serial]. Null when the answer can't be had or says nothing (the caller then behaves
/// as before: an unreachable or older server must never get in the way of logging a call).
Future<SerialAnchor?> fetchSerialAnchor(
  ApiClient api, {
  required String serial,
  String? companyId,
  String? jobKind,
  String? jobId,
  bool enabled = true,
}) async {
  // Pass `session.moduleOn('serial-anchors')`: with the module off the server answers 403, so never ask.
  if (!enabled || serial.trim().isEmpty) return null;
  try {
    final res = await api.request('GET', '/api/serial-anchors', query: {
      'serial': serial.trim(),
      if (companyId != null && companyId.isNotEmpty) 'companyId': companyId,
      'jobKind': ?jobKind,
      if (jobId != null && jobId.isNotEmpty) 'jobId': jobId,
    });
    final data = res.data;
    if (data is! Map || data['anchor'] is! Map) return null;
    return SerialAnchor.fromJson(data['anchor']);
  } catch (_) {
    return null;
  }
}

/// Clear, short messages for the server's new error codes. The server's own `error` text is the fallback.
const kAnchorErrorMessages = {
  'PURCHASE_DATE_REQUIRED': 'Enter the purchase date. It is saved for this serial number and used on every later visit, so it must be filled in.',
  'PURCHASE_DATE_INVALID': 'The purchase date is not valid. Use a real date between 1 Jan 2000 and today.',
  'SERIAL_REQUIRED': 'Enter the serial number first.',
  'ANCHOR_NOT_FOUND': 'This serial has no saved purchase date to correct.',
  'VERSION_CONFLICT': 'Someone changed this purchase date a moment ago. Close this and open it again to see the latest date.',
  'ANCHOR_MODE_OFF': 'Purchase-date correction is not switched on for your firm.',
  'REASON_REQUIRED': 'Write a reason of 10 to 300 characters.',
  'DATE_INVALID': 'The purchase date is not valid. Use a real date between 1 Jan 2000 and today.',
  'PLACEHOLDER_SERIAL': 'This serial number is a placeholder (like NA or 000), so it has no purchase date to correct.',
  'CORRECT_ROOT_SERIAL': 'This unit is a replacement and follows the date of the original unit. Correct the date on the original serial instead.',
  'NOT_GRANDFATHERED': 'This serial no longer has a kept longer cover to review.',
  'CHAIN_ROOT_RE_ISSUED': 'The original unit was re-issued to another customer, so its date cannot be corrected from here.',
};

/// The message to show for an API error [code], or null for a code the app does not know.
String? anchorErrorMessage(String? code, {String? serial, String? rootSerial}) {
  if (code == null) return null;
  final base = kAnchorErrorMessages[code];
  if (base == null) return null;
  if (code == 'CORRECT_ROOT_SERIAL' && rootSerial != null && rootSerial.isNotEmpty) {
    return 'This unit is a replacement and follows the date of the original unit. Correct the date on $rootSerial instead.';
  }
  if (code == 'PURCHASE_DATE_REQUIRED' && serial != null && serial.isNotEmpty) {
    return 'Enter the purchase date for serial $serial. It is saved for this serial number and used on every later visit, so it must be filled in.';
  }
  return base;
}

/// A short phrase for where a saved job's purchase date came from (`purchaseDateSource`).
String purchaseSourceLabel(Object? source) {
  switch ('${source ?? ''}') {
    case 'first_registration':
      return 'First registration of this serial';
    case 'anchor':
      return "This serial's saved purchase date";
    case 'inherited':
      return 'Inherited from the unit it replaced';
    case 'dated_later':
      return 'Added later by staff';
    default:
      return '';
  }
}
