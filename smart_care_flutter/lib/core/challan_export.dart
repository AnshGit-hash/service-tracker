import 'dart:io';

import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';

import 'challan_view.dart';

/// Exports a filtered received-history list as a CSV via the OS share
/// sheet — same columns as the website's transport-challan export
/// (lib/export-transport-challans.ts, historyHeaders/historyRows), as a
/// CSV rather than a true .xlsx (see core/rma_export.dart for why).
Future<void> exportReceivedHistoryToCsv(List<Map<String, dynamic>> rows) async {
  final buffer = StringBuffer();
  void row(List<Object?> cells) => buffer.writeln(cells.map(_csvCell).join(','));

  row(['Received Date', 'Challan No', 'Service Center', 'RMA Code', 'Customer', 'Product', 'Model', 'Serial Number', 'New Serial', 'Action', 'Repair Cost', 'Remarks']);
  for (final item in rows) {
    row([
      formatDateTime(item['receivedAt']),
      item['challanNumber'] ?? '—',
      item['serviceCenterName'] ?? '—',
      item['rmaCode'] ?? '—',
      item['customerName'] ?? '—',
      item['productName'] ?? '—',
      item['modelNo'] ?? '—',
      item['serialNumber'] ?? '—',
      item['newSerialNumber'] ?? '—',
      item['action'] == null ? '—' : receiveActionLabel(item['action']),
      item['repairCost'] ?? 0,
      item['remarks'] ?? '—',
    ]);
  }

  final fileName = 'received_history_${DateTime.now().toIso8601String().split('T').first}.csv';
  final dir = await getTemporaryDirectory();
  final file = File('${dir.path}/$fileName');
  await file.writeAsString(buffer.toString());
  await SharePlus.instance.share(ShareParams(files: [XFile(file.path, mimeType: 'text/csv')], subject: 'Received history export'));
}

String _csvCell(Object? value) {
  final s = '${value ?? ''}';
  if (s.contains(',') || s.contains('"') || s.contains('\n')) {
    return '"${s.replaceAll('"', '""')}"';
  }
  return s;
}
