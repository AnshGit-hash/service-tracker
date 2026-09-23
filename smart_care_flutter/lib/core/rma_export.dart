import 'dart:io';

import 'package:excel/excel.dart';
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';

import 'challan_view.dart' show formatDateTime;
import 'helpers.dart';

/// Exports one RMA's summary, items, status history and payments as an
/// .xlsx file and hands it to the OS share sheet — same data the website's
/// "Export Excel" button puts in an .xlsx (lib/export-service-requests.ts,
/// exportSingleServiceRequestToXlsx).
///
/// This used to be CSV: the `excel` package's `archive` dependency
/// conflicted with the already-used `image` package (image >=4.4.0 all
/// require archive ^4.x, excel requires archive ^3.x). Fixed by pinning
/// `image` to ^4.0.0 (resolves to 4.3.0) — the only file using it
/// (core/text_reader.dart) calls nothing newer than that: decodeImage,
/// bakeOrientation, copyRotate, copyCrop, copyResize, encodeJpg are all
/// long-stable parts of the package's v4 API.
Future<void> exportRmaToXlsx(Map<String, dynamic> request) async {
  final excel = Excel.createExcel();
  final sheetName = excel.getDefaultSheet()!;
  final sheet = excel[sheetName];
  var rowIndex = 0;

  void row(List<Object?> cells, {bool bold = false}) {
    sheet.appendRow(cells.map(_cell).toList());
    if (bold) {
      for (var col = 0; col < cells.length; col++) {
        sheet.cell(CellIndex.indexByColumnRow(columnIndex: col, rowIndex: rowIndex)).cellStyle = CellStyle(bold: true);
      }
    }
    rowIndex++;
  }

  void blank() {
    sheet.appendRow(const []);
    rowIndex++;
  }

  final requester = (request['requesterInfo'] as Map?) ?? const {};
  final collectible = (request['collectible'] as Map?) ?? const {};
  final products = (request['servicedProducts'] as List? ?? []).cast<Map>();
  final statusUpdates = (request['statusUpdates'] as List? ?? []).cast<Map>();
  final payments = (request['payments'] as List? ?? []).cast<Map>();

  row(['Smart Care — RMA ${request['rmaCode'] ?? '—'}'], bold: true);
  row(['Generated', formatDateTime(DateTime.now())]);
  blank();

  row(['Request Summary'], bold: true);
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

  row(['Serviced Products & Items'], bold: true);
  row(['#', 'Product Name', 'Model', 'Company', 'Serial Number', 'Item Status', 'In Warranty', 'Purchase Date', 'Problem Description', 'Service Charge', 'Closed At'], bold: true);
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

  row(['Status History'], bold: true);
  row(['#', 'Status', 'Updated At', 'Updated By', 'Details / Notes'], bold: true);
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
    row(['Payments Collected'], bold: true);
    row(['#', 'Amount', 'Mode', 'Reference', 'Collected At', 'Notes'], bold: true);
    for (var i = 0; i < payments.length; i++) {
      final p = payments[i];
      row([i + 1, p['amount'] ?? 0, p['paymentMode'] ?? '—', p['paymentReference'] ?? '—', formatDateTime(p['collectedAt']), p['notes'] ?? '—']);
    }
  }

  final bytes = excel.encode();
  if (bytes == null) throw Exception('Could not build the export file.');

  final safeRma = '${request['rmaCode'] ?? 'rma'}'.replaceAll(RegExp(r'[^\w.-]+'), '_');
  final fileName = 'RMA_${safeRma}_${DateTime.now().toIso8601String().split('T').first}.xlsx';
  final dir = await getTemporaryDirectory();
  final file = File('${dir.path}/$fileName');
  await file.writeAsBytes(bytes, flush: true);
  await SharePlus.instance.share(ShareParams(
    files: [XFile(file.path, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')],
    subject: 'RMA ${request['rmaCode'] ?? ''} export',
  ));
}

/// Exports a whole (already filtered/searched) list of service requests as
/// one row per item — mirrors the website's `exportServiceRequestsToXlsx`
/// (lib/export-service-requests.ts), minus its cell colouring, which isn't
/// worth the extra weight here. [statusFilterLabel] and [dateRangeLabel] are
/// only for the subtitle row, describing whatever filters the caller already
/// applied to [requests] — this function doesn't filter anything itself.
Future<void> exportServiceRequestsToXlsx(
  List<Map<String, dynamic>> requests, {
  String statusFilterLabel = 'All Statuses',
  String dateRangeLabel = 'All dates',
}) async {
  const headers = [
    'RMA Code', 'Item Status', 'Overall Status', 'Requester Name', 'Requester Phone', 'Requester Type',
    'Product Name', 'Model', 'Company', 'Serial Number', 'Purchase Date', 'In Warranty',
    'Problem Description', 'Item Service Charge', 'Created Date', 'Last Updated', 'Closed At',
  ];

  final dataRows = <List<Object?>>[];
  for (final req in requests) {
    final requester = (req['requesterInfo'] as Map?) ?? const {};
    final products = (req['servicedProducts'] as List? ?? []).cast<Map>();
    for (final p in products) {
      final items = (p['items'] as List? ?? []).cast<Map>();
      for (final it in items) {
        dataRows.add([
          req['rmaCode'] ?? '—',
          labelize('${it['status'] ?? ''}'),
          labelize('${req['status'] ?? ''}'),
          requester['name'] ?? '—',
          requester['phone'] ?? '—',
          requester['type'] == 'dealer' ? 'Dealer' : 'Customer',
          p['productName'] ?? '—',
          p['modelNo'] ?? p['model'] ?? '—',
          p['companyName'] ?? '—',
          it['serialNumber'] ?? '—',
          formatDate(it['purchaseDate']),
          it['inWarranty'] == true ? 'Yes' : 'No',
          it['problemDescription'] ?? '—',
          it['serviceCharge'] ?? 0,
          formatDateTime(req['createdAt']),
          formatDateTime(req['updatedAt']),
          formatDateTime(it['closedAt']),
        ]);
      }
    }
  }

  final excel = Excel.createExcel();
  final sheetName = excel.getDefaultSheet()!;
  final sheet = excel[sheetName];
  var rowIndex = 0;
  void row(List<Object?> cells, {bool bold = false}) {
    sheet.appendRow(cells.map(_cell).toList());
    if (bold) {
      for (var col = 0; col < cells.length; col++) {
        sheet.cell(CellIndex.indexByColumnRow(columnIndex: col, rowIndex: rowIndex)).cellStyle = CellStyle(bold: true);
      }
    }
    rowIndex++;
  }

  row(['Service Requests Export'], bold: true);
  row(['Status: $statusFilterLabel  ·  Dates: $dateRangeLabel  ·  Exported: ${formatDateTime(DateTime.now())}  ·  Items: ${dataRows.length}']);
  sheet.appendRow(const []);
  rowIndex++;
  row(headers, bold: true);
  for (final r in dataRows) {
    row(r);
  }

  final bytes = excel.encode();
  if (bytes == null) throw Exception('Could not build the export file.');

  final fileName = 'service_requests_${DateTime.now().toIso8601String().split('T').first}.xlsx';
  final dir = await getTemporaryDirectory();
  final file = File('${dir.path}/$fileName');
  await file.writeAsBytes(bytes, flush: true);
  await SharePlus.instance.share(ShareParams(
    files: [XFile(file.path, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')],
    subject: 'Service requests export',
  ));
}

CellValue? _cell(Object? value) {
  if (value == null) return null;
  if (value is int) return IntCellValue(value);
  if (value is double) return DoubleCellValue(value);
  if (value is num) return DoubleCellValue(value.toDouble());
  return TextCellValue('$value');
}
