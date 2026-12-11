import 'package:url_launcher/url_launcher.dart';

import '../widgets/common.dart' show statusLabel;

/// A phone number in WhatsApp's international format (digits only, with the
/// country code), or null if it can't be one. Indian numbers are typed every
/// which way — `98765 43210`, `+91 98765-43210`, `09876543210` — so those are
/// normalised to `919876543210`. Anything already international is kept.
String? whatsappNumber(String? raw) {
  var d = (raw ?? '').replaceAll(RegExp(r'\D'), '');
  if (d.isEmpty) return null;
  if (d.length == 11 && d.startsWith('0')) d = d.substring(1);
  if (d.length == 10) return '91$d';
  if (d.length == 12 && d.startsWith('91')) return d;
  if (d.length >= 11 && d.length <= 15) return d; // other countries
  return null;
}

/// `https://wa.me/<number>?text=…` — opens WhatsApp on that chat with the text
/// filled in. With no number, WhatsApp lets the user pick who to send it to.
Uri whatsappUri({String? phone, required String text}) {
  final number = whatsappNumber(phone);
  // Spaces must be %20 (Uri.https would write '+', which WhatsApp doesn't treat as a space).
  return Uri.parse('https://wa.me/${number ?? ''}?text=${Uri.encodeComponent(text)}');
}

Future<bool> openWhatsApp({String? phone, required String text}) async {
  try {
    return await launchUrl(whatsappUri(phone: phone, text: text), mode: LaunchMode.externalApplication);
  } catch (_) {
    return false;
  }
}

/// Public tracking page of the default (SaaS) server. A connected company passes its own via `AppSession.trackUrl`.
const kDefaultTrackUrl = 'https://smarttcare.com/track';

/// The status message for an RMA, addressed to the customer.
/// [rma] is either the firm-side record or the customer/public one — both carry
/// `rmaCode`, `status`, `servicedProducts` and `requesterInfo`.
///
/// A customer sharing their own repair passes [forwarding] so it doesn't greet
/// them by name (they're sending it to someone else).
String rmaStatusMessage(Map<String, dynamic> rma, {String? firmName, bool forwarding = false, String trackUrl = kDefaultTrackUrl}) {
  final requester = (rma['requesterInfo'] as Map?) ?? const {};
  final name = '${requester['name'] ?? ''}'.trim();
  final firm = (firmName ?? '${(rma['firmInfo'] as Map?)?['name'] ?? ''}').trim();
  final status = statusLabel('${rma['status'] ?? 'in_for_service'}', rma: true);
  final code = '${rma['rmaCode'] ?? ''}';
  final b = StringBuffer();
  if (forwarding) {
    b.write('Repair update — $code');
  } else {
    b.write(name.isEmpty ? 'Hello' : 'Hello $name');
    b.write(', here is the update on your repair $code');
  }
  b
    ..write(firm.isEmpty ? '' : ' at $firm')
    ..writeln(':')
    ..writeln()
    ..writeln('Status: $status');
  final products = (rma['servicedProducts'] as List? ?? const []).cast<Map>();
  for (final p in products) {
    final product = '${p['productName'] ?? p['name'] ?? ''}'.trim();
    if (product.isEmpty) continue;
    final items = (p['items'] as List? ?? const []).cast<Map>();
    b.writeln('• $product${items.length > 1 ? ' × ${items.length}' : ''}');
  }
  b
    ..writeln()
    ..write(forwarding ? 'Track it at $trackUrl with the code $code.' : 'You can track it any time at $trackUrl with the code $code.');
  return b.toString();
}
