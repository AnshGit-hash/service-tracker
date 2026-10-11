import 'onsite_warranty.dart' show addMonthsUtc;

/// What a new on-site ticket can carry beyond the customer, product and issue.
/// The lists mirror the server's (`GET /api/on-site/requests/options`), which
/// re-checks every value, so anything sent from here is something the form offers.

class Choice {
  const Choice(this.value, this.label, [this.startHour = 9]);
  final String value;
  final String label;

  /// Only used by [timeSlots]: the hour a visit in this slot starts.
  final int startHour;
}

const serviceTypes = [
  Choice('repair', 'Repair'),
  Choice('maintenance', 'Maintenance / servicing'),
  Choice('inspection', 'Inspection / diagnosis'),
  Choice('amc', 'AMC visit'),
];

const priorities = [Choice('normal', 'Normal'), Choice('urgent', 'Urgent')];

const issueCategories = [
  Choice('not_working', 'Not working / no power'),
  Choice('performance', 'Poor performance'),
  Choice('noise_or_leak', 'Noise, smell or leak'),
  Choice('physical_damage', 'Physical damage'),
  Choice('display_or_controls', 'Display or controls'),
  Choice('other', 'Other'),
];

const timeSlots = [
  Choice('anytime', 'Any time', 9),
  Choice('morning', 'Morning (9 am – 12 pm)', 9),
  Choice('afternoon', 'Afternoon (12 – 4 pm)', 12),
  Choice('evening', 'Evening (4 – 7 pm)', 16),
];

/// The label for [value], or '' when it isn't one of [list] (old tickets have none of these).
String choiceLabel(List<Choice> list, Object? value) {
  for (final c in list) {
    if (c.value == value) return c.label;
  }
  return '';
}

/// The digits of a phone number without a leading +91 / 91 / 0.
String localPhoneDigits(String? phone) {
  final digits = (phone ?? '').replaceAll(RegExp(r'\D'), '');
  if (digits.startsWith('91') && digits.length == 12) return digits.substring(2);
  if (digits.startsWith('0') && digits.length == 11) return digits.substring(1);
  return digits;
}

/// True for a 10-digit Indian mobile number, however it was typed.
bool isValidPhone10(String? phone) => localPhoneDigits(phone).length == 10;

/// Marked urgent when it was logged and still open (a closed or cancelled ticket is no longer urgent).
bool isUrgentTicket(Map<String, dynamic> job) {
  final status = '${job['status'] ?? ''}';
  return job['priority'] == 'urgent' && status != 'closed' && status != 'cancelled';
}

/// The visit time for a date and a time slot: that day, at the slot's start, in the phone's own time zone.
DateTime visitTimeFor(DateTime date, String slot) {
  final start = timeSlots.firstWhere((s) => s.value == slot, orElse: () => timeSlots.first).startHour;
  return DateTime(date.year, date.month, date.day, start);
}

/// What the purchase date and the product's warranty months (from the product list) say about the
/// warranty, or null until both are known.
({bool ended, DateTime expires})? warrantyHint(DateTime? purchase, int? months, {DateTime? now}) {
  final m = months;
  if (purchase == null || m == null || m < 0) return null;
  final expires = addMonthsUtc(DateTime.utc(purchase.year, purchase.month, purchase.day), m);
  final today = now ?? DateTime.now();
  final ended = DateTime.utc(today.year, today.month, today.day).isAfter(expires);
  return (ended: ended, expires: expires);
}

String _ymd(DateTime d) => '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// Everything on the new-ticket form, as typed. [problemWith] says what is wrong (if anything) and
/// [toBody] is what goes to `POST` / `PATCH /api/on-site/requests`.
class TicketDraft {
  TicketDraft();

  String customerName = '', customerPhone = '', alternatePhone = '', address = '', pincode = '';
  String productName = '', model = '', serial = '', problem = '';
  String serviceType = 'repair', priority = 'normal', issueCategory = '', timeSlot = 'anytime';

  /// The day of purchase (only the date counts).
  DateTime? purchaseDate;

  /// The serial has no purchase date on record and the firm enforces one (set from the serial's anchor).
  bool purchaseDateRequired = false;
  String biller = '', invoiceUrl = '';
  String landmark = '', mapLink = '', contactName = '', contactPhone = '';

  /// Assign while creating (new tickets only).
  String? engineerId;
  DateTime? visitDate;
  String assignmentNotes = '';
  bool notifyCustomer = true, saveContact = false;

  /// A draft filled from a ticket that is being edited. Old tickets simply have none of the newer fields.
  factory TicketDraft.fromJob(Map<String, dynamic> job) {
    Map<String, dynamic> map(Object? v) => v is Map ? Map<String, dynamic>.from(v) : const {};
    final customer = map(job['customerDetails']);
    final product = map(job['productDetails']);
    final billing = map(job['billingDetails']);
    final site = map(job['siteDetails']);
    String s(Object? v) => v == null ? '' : '$v';
    final bought = DateTime.tryParse(s(billing['billingDate']));
    final d = TicketDraft()
      ..customerName = s(customer['name'])
      ..customerPhone = s(customer['phone'])
      ..alternatePhone = s(customer['alternatePhone'])
      ..address = s(customer['address'])
      ..pincode = s(customer['pincode'])
      ..productName = s(product['name'])
      ..model = s(product['model'])
      ..serial = s(product['serialNumber'])
      ..problem = s(product['problemDescription'])
      ..serviceType = choiceLabel(serviceTypes, job['serviceType']).isEmpty ? 'repair' : s(job['serviceType'])
      ..priority = job['priority'] == 'urgent' ? 'urgent' : 'normal'
      ..issueCategory = choiceLabel(issueCategories, job['issueCategory']).isEmpty ? '' : s(job['issueCategory'])
      ..purchaseDate = bought == null ? null : DateTime.utc(bought.toUtc().year, bought.toUtc().month, bought.toUtc().day)
      ..biller = s(billing['billerName'])
      ..invoiceUrl = s(billing['invoiceUrl'])
      ..landmark = s(site['landmark'])
      ..mapLink = s(site['mapLink'])
      ..contactName = s(site['contactName'])
      ..contactPhone = s(site['contactPhone'])
      ..timeSlot = choiceLabel(timeSlots, site['preferredTimeSlot']).isEmpty ? 'anytime' : s(site['preferredTimeSlot']);
    return d;
  }

  /// The first thing that stops the ticket being saved, in words for the user; null when it is fine.
  String? problemWith({DateTime? now}) {
    if (customerName.trim().isEmpty || customerPhone.trim().isEmpty || address.trim().isEmpty) return "Please fill in the customer's name, phone number and address.";
    if (productName.trim().isEmpty || problem.trim().isEmpty) return 'Please fill in the product and the reported issue.';
    if (!isValidPhone10(customerPhone)) return 'Please enter a valid 10-digit customer phone number.';
    if (alternatePhone.trim().isNotEmpty && !isValidPhone10(alternatePhone)) return 'Please enter a valid 10-digit alternate phone number.';
    if (contactPhone.trim().isNotEmpty && !isValidPhone10(contactPhone)) return 'Please enter a valid 10-digit on-site contact number.';
    if (mapLink.trim().isNotEmpty && !RegExp(r'^https?://\S+$', caseSensitive: false).hasMatch(mapLink.trim())) return 'The map link must start with http:// or https://.';
    final today = now ?? DateTime.now();
    if (purchaseDate != null && DateTime.utc(purchaseDate!.year, purchaseDate!.month, purchaseDate!.day).isAfter(DateTime.utc(today.year, today.month, today.day))) {
      return "The purchase date can't be in the future.";
    }
    if (purchaseDateRequired && purchaseDate == null && serial.trim().isNotEmpty) {
      return 'Enter the purchase date for this serial number. It is saved and used on every later visit.';
    }
    if (visitDate != null && engineerId == null) return 'Choose an engineer for the visit, or clear the visit date.';
    return null;
  }

  Map<String, dynamic> toBody({required bool editing}) {
    final body = <String, dynamic>{
      'customerDetails': {
        'name': customerName.trim(),
        'phone': customerPhone.trim(),
        'alternatePhone': alternatePhone.trim(),
        'address': address.trim(),
        'pincode': pincode.trim(),
      },
      'productDetails': {'name': productName.trim(), 'model': model.trim(), 'serialNumber': serial.trim(), 'problemDescription': problem.trim()},
      'billingDetails': {
        'billerName': biller.trim(),
        'billingDate': purchaseDate == null ? null : _ymd(purchaseDate!),
        'invoiceUrl': invoiceUrl,
      },
      'serviceType': serviceType,
      'priority': priority,
      'issueCategory': issueCategory,
      'siteDetails': {
        'landmark': landmark.trim(),
        'mapLink': mapLink.trim(),
        'contactName': contactName.trim(),
        'contactPhone': contactPhone.trim(),
        'preferredTimeSlot': timeSlot,
      },
    };
    if (!editing) {
      body['notifyCustomer'] = notifyCustomer;
      body['saveContact'] = saveContact;
      if (engineerId != null) {
        body['assignment'] = {
          'engineerId': engineerId,
          'expectedVisitAt': visitDate == null ? null : visitTimeFor(visitDate!, timeSlot).toUtc().toIso8601String(),
          'notes': assignmentNotes.trim(),
        };
      }
    }
    return body;
  }
}
