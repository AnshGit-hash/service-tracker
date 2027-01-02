import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/helpers.dart';
import '../../theme/app_theme.dart';
import '../../widgets/common.dart';
import '../../widgets/sheet_scaffold.dart';
import 'firm_data.dart';

Future<void> showDailyReportSheet(BuildContext context) async {
  final api = context.read<FirmData>().session.api;
  Map<String, dynamic>? data;
  String? error;
  try {
    final res = await api.request('GET', '/api/firm-admin/reports/daily');
    data = Map<String, dynamic>.from(res.data as Map);
  } catch (e) {
    error = friendlyError(e);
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
