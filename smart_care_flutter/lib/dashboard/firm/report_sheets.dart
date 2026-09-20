import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/helpers.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/sheet_scaffold.dart';
import 'firm_data.dart';

Future<void> showCollectionsReportSheet(BuildContext context) async {
  final api = context.read<FirmData>().session.api;
  Map<String, dynamic>? data;
  String? error;
  try {
    final res = await api.request('GET', '/api/firm-admin/reports/collections');
    data = Map<String, dynamic>.from(res.data as Map);
  } catch (e) {
    error = e.toString();
  }
  if (!context.mounted) return;
  showScSheet(
    context,
    title: 'Collections',
    subtitle: 'Payment ledger',
    child: error != null
        ? Text(error, style: const TextStyle(fontSize: 12, color: AppColors.dangerText))
        : Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(children: [
                Expanded(
                  child: KpiTile(label: 'Total collected', value: formatRupees(data!['totalCollected'] ?? 0), sub: '${data['paymentCount'] ?? 0} payments'),
                ),
              ]),
              const SizedBox(height: 16),
              const SectionLabel('By customer'),
              ...((data['byCustomer'] as List? ?? []).cast<Map>().map((c) => Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: FactRow(k: '${c['customerName'] ?? ''}', v: formatRupees(c['total'] ?? 0)),
                  ))),
              if ((data['byCustomer'] as List? ?? []).isEmpty) const EmptyState(icon: PhosphorIconsRegular.wallet, text: 'No payments in range.', padding: EdgeInsets.symmetric(vertical: 12)),
            ],
          ),
  );
}

Future<void> showDailyReportSheet(BuildContext context) async {
  final api = context.read<FirmData>().session.api;
  Map<String, dynamic>? data;
  String? error;
  try {
    final res = await api.request('GET', '/api/firm-admin/reports/daily');
    data = Map<String, dynamic>.from(res.data as Map);
  } catch (e) {
    error = e.toString();
  }
  if (!context.mounted) return;
  showScSheet(
    context,
    title: "Today's report",
    child: error != null
        ? Text(error, style: const TextStyle(fontSize: 12, color: AppColors.dangerText))
        : Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const SectionLabel('New requests'),
              ...((data!['newRequests'] as List? ?? []).cast<Map>().map((r) => Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: FactRow(k: '${r['rmaCode'] ?? ''}', v: '${r['customerName'] ?? ''}'),
                  ))),
              if ((data['newRequests'] as List? ?? []).isEmpty) Padding(padding: const EdgeInsets.only(bottom: 12), child: Text('None yet today.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.5)))),
              const SizedBox(height: 14),
              const SectionLabel("Today's status updates"),
              ...((data['todaysUpdates'] as List? ?? []).cast<Map>().map((u) => Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: FactRow(k: '${u['rmaCode'] ?? ''} · ${u['serialNumber'] ?? ''}', v: labelize('${u['newStatus'] ?? ''}')),
                  ))),
              if ((data['todaysUpdates'] as List? ?? []).isEmpty) Text('No updates yet today.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.5))),
            ],
          ),
  );
}
