import 'dart:io';

import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';

import 'challan_view.dart' show formatDateTime;
import 'helpers.dart';

/// Exports one RMA's summary, items, status history and payments as a CSV file
/// and hands it to the OS share sheet — same data the website's "Export Excel"
/// button puts in an .xlsx (lib/export-service-requests.ts,
/// exportSingleServiceRequestToXlsx), as a CSV instead: a true .xlsx writer
/// conflicts irreconcilably with this app's existing `image` package (both pin
/// incompatible major versions of `archive`), and a commercial xlsx library
/// isn't this app's call to add. CSV opens in Excel/Sheets identically for
/// tabular data; it just can't carry the coloured status badges.
Future<void> exportRmaToCsv(Map<String, dynamic> request) async {
  final buffer = StringBuffer();
  void row(List<Object?> cells) => buffer.writeln(cells.map(_csvCell).join(','));
  void blank() => buffer.writeln();

  final requester = (request['requesterInfo'] as Map?) ?? const {};
  final collectible = (request['collectible'] as Map?) ?? const {};
  final products = (request['servicedProducts'] as List? ?? []).cast<Map>();
  final statusUpdates = (request['statusUpdates'] as List? ?? []).cast<Map>();
  final payments = (request['payments'] as List? ?? []).cast<Map>();

  row(['Smart Care — RMA ${request['rmaCode'] ?? '—'}']);
  row(['Generated', formatDateTime(DateTime.now())]);
  blank();

  row(['Request Summary']);
  row(['RMA Code', request['rmaCode'] ?? '—']);
  row(['Overall Status', labelize('${request['status'] ?? ''}')]);
  row(['Requester Name', requester['name'] ?? '—']);
  row(['Requester Phone', requester['phone'] ?? '—']);
  row(['Requester Type', requester['type'] == 'dealer' ? 'Dealer' : 'Customer']);
  row(['Requester Address', requester['address'] ?? '—']);
  row(['Created By', request['createdBy'] ?? '—']);
  row(['Created At', formatDateTime(request['createdAt'])]);
  row(['Last Updated', formatDateTime(request['updatedAt'])]);
  row(['Bill Reference', request['billReferenceNo'] ?? '—']);
  if (collectible.isNotEmpty) {
    row(['Service Charge (₹)', collectible['serviceCharge'] ?? 0]);
    row(['Courier Charge (₹)', collectible['courierCharge'] ?? 0]);
    row(['Amount Due (₹)', collectible['amountDue'] ?? 0]);
    row(['Amount Collected (₹)', collectible['amountCollected'] ?? 0]);
    row(['Balance Due (₹)', collectible['balanceDue'] ?? 0]);
  } else if (request['overallServiceCharge'] != null) {
    row(['Overall Service Charge (₹)', request['overallServiceCharge']]);
  }
  blank();

  row(['Serviced Products & Items']);
  row(['#', 'Product Name', 'Model', 'Company', 'Serial Number', 'Item Status', 'In Warranty', 'Purchase Date', 'Problem Description', 'Service Charge', 'Closed At']);
  var itemIndex = 0;
  for (final p in products) {
    final items = (p['items'] as List? ?? []).cast<Map>();
    for (final it in items) {
      itemIndex++;
      row([
        itemIndex,
        p['productName'] ?? '—',
        p['modelNo'] ?? '—',
        p['companyName'] ?? '—',
        it['serialNumber'] ?? '—',
        labelize('${it['status'] ?? ''}'),
        it['inWarranty'] == true ? 'Yes' : 'No',
        formatDate(it['purchaseDate']),
        it['problemDescription'] ?? '—',
        it['serviceCharge'] ?? 0,
        formatDateTime(it['closedAt']),
      ]);
    }
  }
  blank();

  row(['Status History']);
  row(['#', 'Status', 'Updated At', 'Updated By', 'Details / Notes']);
  if (statusUpdates.isEmpty) {
    row(['—', 'No status updates', '—', '—', '—']);
  } else {
    final sorted = [...statusUpdates]..sort((a, b) => '${b['updatedAt']}'.compareTo('${a['updatedAt']}'));
    for (var i = 0; i < sorted.length; i++) {
      final u = sorted[i];
      final details = (u['details'] as Map?) ?? const {};
      final parts = <String>[
        if ('${details['item'] ?? ''}'.isNotEmpty) 'Item: ${details['item']}',
        if ('${details['notes'] ?? ''}'.isNotEmpty) '${details['notes']}',
        if ('${details['note'] ?? ''}'.isNotEmpty) '${details['note']}',
        if ('${details['changes'] ?? ''}'.isNotEmpty) '${details['changes']}',
        if ('${details['challanNumber'] ?? ''}'.isNotEmpty) 'Challan: ${details['challanNumber']}',
        if ('${details['courierName'] ?? ''}'.isNotEmpty) 'Courier: ${details['courierName']}',
        if ('${details['docketNumber'] ?? ''}'.isNotEmpty) 'Docket: ${details['docketNumber']}',
        if (details['repairCost'] != null && '${details['repairCost']}'.isNotEmpty) 'Repair Cost: ₹${details['repairCost']}',
        if (details['replacements'] is List && (details['replacements'] as List).isNotEmpty)
          'Replacements: ${(details['replacements'] as List).map((r) => '${(r as Map)['oldSerial'] ?? '?'} → ${r['newSerial'] ?? '?'}').join('; ')}',
      ];
      row([
        i + 1,
        u['status'] == 'informationUpdated' ? 'Information Updated' : labelize('${u['status'] ?? ''}'),
        formatDateTime(u['updatedAt']),
        u['updatedBy'] ?? '—',
        parts.isEmpty ? '—' : parts.join(' | '),
      ]);
    }
  }

  if (payments.isNotEmpty) {
    blank();
    row(['Payments Collected']);
    row(['#', 'Amount', 'Mode', 'Reference', 'Collected At', 'Notes']);
    for (var i = 0; i < payments.length; i++) {
      final p = payments[i];
      row([i + 1, p['amount'] ?? 0, p['paymentMode'] ?? '—', p['paymentReference'] ?? '—', formatDateTime(p['collectedAt']), p['notes'] ?? '—']);
    }
  }

  final safeRma = '${request['rmaCode'] ?? 'rma'}'.replaceAll(RegExp(r'[^\w.-]+'), '_');
  final fileName = 'RMA_${safeRma}_${DateTime.now().toIso8601String().split('T').first}.csv';
  final dir = await getTemporaryDirectory();
  final file = File('${dir.path}/$fileName');
  await file.writeAsString(buffer.toString());
  await SharePlus.instance.share(ShareParams(files: [XFile(file.path, mimeType: 'text/csv')], subject: 'RMA ${request['rmaCode'] ?? ''} export'));
}

String _csvCell(Object? value) {
  final s = '${value ?? ''}';
  if (s.contains(',') || s.contains('"') || s.contains('\n')) {
    return '"${s.replaceAll('"', '""')}"';
  }
  return s;
}
