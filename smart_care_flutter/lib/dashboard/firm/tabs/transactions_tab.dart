import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../firm_data.dart';

/// Read-only subscription-payment history (firmAdmin only).
class TransactionsTab extends StatelessWidget {
  const TransactionsTab({super.key});
  @override
  Widget build(BuildContext context) {
    final d = context.watch<FirmData>();
    return Scaffold(
      appBar: const AppHeader(title: 'Billing & transactions'),
      body: d.transactions.isEmpty
          ? const EmptyState(icon: PhosphorIconsRegular.receipt, text: 'No subscription payments recorded yet.')
          : ListView.separated(
              padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
              itemCount: d.transactions.length,
              separatorBuilder: (_, _) => const SizedBox(height: 9),
              itemBuilder: (context, i) {
                final t = d.transactions[i];
                return Container(
                  padding: const EdgeInsets.all(13),
                  decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('₹${t['amount'] ?? 0}', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500)),
                            const SizedBox(height: 3),
                            Text('${labelize('${t['paymentMode'] ?? ''}')} · ${t['durationMonths'] ?? 0} mo · ${formatDate(t['createdAt'])}', maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5))),
                          ],
                        ),
                      ),
                      if (t['receiptUrl'] != null) ScIconButton(icon: PhosphorIconsRegular.filePdf, onTap: () => openExternalUrl(context, '${t['receiptUrl']}')),
                    ],
                  ),
                );
              },
            ),
    );
  }
}
