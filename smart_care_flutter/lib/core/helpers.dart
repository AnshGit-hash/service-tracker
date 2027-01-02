import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';

import 'api_client.dart';
import 'serial_anchor.dart' show anchorErrorMessage;

/// Pure, framework-light utilities for dealing with the backend's loosely
/// and inconsistently typed JSON (see API_REFERENCE.md — there is no single
/// response envelope, and id fields are sometimes `id`, sometimes `_id`).
/// Ported unchanged from the original client — this layer was already
/// correct and is worth keeping regardless of UI framework.

void push(BuildContext context, Widget page) =>
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => page));

void showSnack(BuildContext context, String message, {bool error = false}) {
  ScaffoldMessenger.of(context).showSnackBar(
    SnackBar(
      content: Text(message),
      backgroundColor: error ? Colors.red.shade700 : Colors.green.shade700,
    ),
  );
}

List<Map<String, dynamic>> normalizeItems(dynamic data) {
  if (data == null) return [];
  if (data is List) {
    return data.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
  }
  if (data is Map<String, dynamic>) {
    for (final value in data.values) {
      if (value is List) {
        return value.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
      }
    }
    return [data];
  }
  return [];
}

Map<String, dynamic> flatten(Map<String, dynamic> source, [String prefix = '']) {
  final out = <String, dynamic>{};
  source.forEach((key, value) {
    final path = prefix.isEmpty ? key : '$prefix.$key';
    if (value is Map<String, dynamic>) {
      out.addAll(flatten(value, path));
    } else if (value is List) {
      out[path] = '${value.length} item${value.length == 1 ? '' : 's'}';
    } else {
      out[path] = value;
    }
  });
  return out;
}

Object? valueOf(Map<String, dynamic> item, String key) {
  dynamic current = item;
  for (final part in key.split('.')) {
    if (current is Map && current.containsKey(part)) {
      current = current[part];
    } else if (current is List && current.isNotEmpty && current.first is Map) {
      current = current.first[part];
    } else {
      return null;
    }
  }
  return current;
}

String recordId(Map<String, dynamic> item) => '${item['id'] ?? item['_id'] ?? ''}';

String formatDate(dynamic value) {
  if (value == null || '$value'.isEmpty) return 'N/A';
  final parsed = DateTime.tryParse('$value');
  if (parsed == null) return '$value';
  return '${parsed.day.toString().padLeft(2, '0')}/${parsed.month.toString().padLeft(2, '0')}/${parsed.year}';
}

/// When a payment of a service request was taken and by whom, e.g. "02/01/2027, by Anita Sharma".
/// The name is missing when that user no longer exists, and from a server that does not send it yet.
String paymentTakenText(Map payment) {
  final by = '${payment['collectedByName'] ?? ''}'.trim();
  return '${formatDate(payment['collectedAt'])}${by.isEmpty ? '' : ', by $by'}';
}

String dateInput(dynamic value) {
  if (value == null || '$value'.isEmpty) return '';
  final parsed = DateTime.tryParse('$value');
  if (parsed == null) return '';
  return '${parsed.year.toString().padLeft(4, '0')}-${parsed.month.toString().padLeft(2, '0')}-${parsed.day.toString().padLeft(2, '0')}';
}

/// Suggests in/out of warranty from a purchase date + the product's warranty period.
/// Mirrors the website's `computeInWarranty` (lib/utils.ts) so both clients default an
/// item's warranty status the same way; staff can still override it by hand afterward.
bool computeInWarranty(String? purchaseDate, num? warrantyMonths) {
  if (purchaseDate == null || purchaseDate.isEmpty || warrantyMonths == null || warrantyMonths <= 0) return true;
  final purchased = DateTime.tryParse(purchaseDate);
  if (purchased == null) return true;
  final expiry = DateTime(purchased.year, purchased.month + warrantyMonths.toInt(), purchased.day);
  return !DateTime.now().isAfter(expiry);
}

Map<String, dynamic>? firstRecordWhere(
  List<Map<String, dynamic>> records,
  bool Function(Map<String, dynamic> record) test,
) {
  for (final record in records) {
    if (test(record)) return record;
  }
  return null;
}

String? firstText(Map<String, dynamic> item, List<String> keys) {
  for (final key in keys) {
    final value = valueOf(item, key);
    if (value != null && '$value'.trim().isNotEmpty) return '$value';
  }
  return null;
}

String? statusText(Map<String, dynamic> item) {
  final status = valueOf(item, 'status') ?? valueOf(item, 'currentStatus');
  return status == null ? null : '$status';
}

/// The path-templating engine behind every `{user.id}` / `{firmId}` /
/// `{rmaCode}`-shaped API path used across the app.
String fillTemplate(String template, UserSession user, Map<String, dynamic>? item) {
  String out = template
      .replaceAll('{user.id}', Uri.encodeComponent(user.id))
      .replaceAll('{user.phone}', Uri.encodeComponent(user.phone ?? ''))
      .replaceAll('{firmId}', Uri.encodeComponent(user.firmId ?? ''));
  final merged = <String, dynamic>{};
  if (item != null) {
    merged.addAll(flatten(item));
    merged.addAll(item);
  }
  for (final entry in merged.entries) {
    out = out.replaceAll('{${entry.key}}', Uri.encodeComponent('${entry.value}'));
  }
  out = out.replaceAll(RegExp(r'\{[^}]+\}'), '');
  return out;
}

String labelize(String text) {
  final spaced = text
      .replaceAll('_', ' ')
      .replaceAll('-', ' ')
      .replaceAllMapped(RegExp(r'([a-z])([A-Z])'), (m) => '${m[1]} ${m[2]}');
  return spaced
      .split('.')
      .last
      .split(' ')
      .map((w) => w.isEmpty ? w : '${w[0].toUpperCase()}${w.substring(1)}')
      .join(' ');
}

String roleLabel(String role) => labelize(
      role.replaceAll('firmAdmin', 'Firm Admin').replaceAll('masterAdmin', 'Master Admin').replaceAll('branchManager', 'Service Center Manager'),
    );

String prettyJson(Object object) => const JsonEncoder.withIndent('  ').convert(object);

Future<void> openExternalUrl(BuildContext context, String? url) async {
  final trimmed = url?.trim() ?? '';
  if (trimmed.isEmpty) {
    showSnack(context, 'No document URL available.', error: true);
    return;
  }
  final uri = Uri.tryParse(trimmed);
  if (uri == null || !(uri.isScheme('http') || uri.isScheme('https'))) {
    showSnack(context, 'Invalid document URL.', error: true);
    return;
  }
  final launched = await launchUrl(uri, mode: LaunchMode.externalApplication);
  if (!launched && context.mounted) {
    showSnack(context, 'Could not open document.', error: true);
  }
}

/// Opens the phone's dialler with [phone] ready to call.
Future<void> callNumber(BuildContext context, String? phone) async {
  final number = (phone ?? '').trim();
  if (number.isEmpty) return;
  final launched = await launchUrl(Uri(scheme: 'tel', path: number));
  if (!launched && context.mounted) showSnack(context, 'Could not open the dialler.', error: true);
}

Future<void> copyAndOpenUrl(BuildContext context, String? url) async {
  final trimmed = url?.trim() ?? '';
  if (trimmed.isEmpty) {
    showSnack(context, 'No document URL available.', error: true);
    return;
  }
  await Clipboard.setData(ClipboardData(text: trimmed));
  if (!context.mounted) return;
  await openExternalUrl(context, trimmed);
}

/// Rupees with Indian digit grouping, e.g. `24715` -> `₹24,715`,
/// `1234567.5` -> `₹12,34,567.50`. Accepts numbers or numeric strings.
String formatRupees(dynamic value) {
  final n = value is num ? value : (num.tryParse('$value') ?? 0);
  final f = NumberFormat.decimalPattern('en_IN')
    ..minimumFractionDigits = n % 1 == 0 ? 0 : 2
    ..maximumFractionDigits = 2;
  return '₹${f.format(n)}';
}

/// What to tell the user for a failed request: the server's own message when it
/// answered, or plain language when there's simply no connection.
const kTimeoutMessage = 'The server took too long to answer. Your change may have been saved: refresh and check before trying again.';

/// Compares phone numbers the way the server does: digits only, without +91 / leading 0.
String normalizePhone(String? raw) {
  var d = (raw ?? '').replaceAll(RegExp(r'[^0-9]'), '');
  if (d.length > 10 && d.startsWith('91')) d = d.substring(d.length - 10);
  if (d.length == 11 && d.startsWith('0')) d = d.substring(1);
  return d;
}

String friendlyError(Object e) {
  if (e is ApiException) {
    final anchorMessage = anchorErrorMessage(e.code, serial: '${e.details?['serial'] ?? ''}', rootSerial: '${e.details?['rootSerial'] ?? ''}');
    if (anchorMessage != null) return anchorMessage;
    final wait = e.retryAfterSeconds;
    final hasTime = RegExp(r'second|minute|\bsec\b|\bmin\b|hour', caseSensitive: false).hasMatch(e.message);
    if (e.isRateLimited && wait != null && wait > 0 && !hasTime) {
      return '${e.message} Try again in ${wait >= 90 ? '${(wait / 60).ceil()} minutes' : '$wait seconds'}.';
    }
    return e.message;
  }
  // A timeout is not "no connection": the server may well have received and saved the request.
  if (e is TimeoutException) return kTimeoutMessage;
  final text = e.toString();
  final offline = e is SocketException || e is HandshakeException || text.contains('SocketException') || text.contains('ClientException') || text.contains('Failed host lookup');
  return offline ? "No connection — check your internet and try again." : text;
}
