import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../firm_data.dart';
import '../../../widgets/pdf_viewer_screen.dart';

/// Billing (firmAdmin only): the current plan, then the read-only
/// subscription-payment history.
class TransactionsTab extends StatelessWidget {
  const TransactionsTab({super.key});
  @override
  Widget build(BuildContext context) {
    final d = context.watch<FirmData>();
    final firm = d.firm ?? const <String, dynamic>{};
    final tier = firm['subscriptionTier'] == null ? null : labelize('${firm['subscriptionTier']}');
    final expiry = firm['subscriptionExpiryDate'] == null ? null : formatDate(firm['subscriptionExpiryDate']);
    final used = firm['monthlyRequestCount'];

    return Scaffold(
      appBar: AppHeader(
        title: 'Billing',
        subtitle: [if (tier != null) '$tier plan', if (expiry != null) 'renews $expiry'].join(' · '),
        showBack: false,
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 2, 18, 24),
        children: [
          if (tier != null)
            Container(
              padding: const EdgeInsets.fromLTRB(15, 16, 15, 16),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: AppColors.accent700),
                gradient: const LinearGradient(begin: Alignment(-0.6, -1), end: Alignment(0.6, 1), colors: [AppColors.accent900, AppColors.surface], stops: [0, 0.7]),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(children: [
                    const Icon(PhosphorIconsRegular.crownSimple, size: 18, color: AppColors.accent400),
                    const SizedBox(width: 8),
                    const Text('CURRENT PLAN', style: TextStyle(fontSize: 10, letterSpacing: 1.2, color: AppColors.accent400)),
                  ]),
                  const SizedBox(height: 12),
                  Text(tier, style: const TextStyle(fontSize: 25, fontWeight: FontWeight.w500, letterSpacing: -0.5)),
                  const SizedBox(height: 4),
                  Text(expiry == null ? 'No expiry date set' : 'Renews $expiry', style: TextStyle(fontSize: 12.5, color: AppColors.textMuted(0.6))),
                  if (used != null) ...[
                    const SizedBox(height: 14),
                    Text('$used ${used == 1 ? 'RMA' : 'RMAs'} logged this month', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.55))),
                  ],
                ],
              ),
            ),
          const SizedBox(height: 22),
          const SectionLabel('Payment history'),
          if (d.transactions.isEmpty)
            const EmptyState(icon: PhosphorIconsRegular.receipt, text: 'No subscription payments recorded yet.', padding: EdgeInsets.symmetric(vertical: 36))
          else
            for (final t in d.transactions) ...[
              Container(
                padding: const EdgeInsets.all(13),
                decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(formatRupees(t['amount'] ?? 0), style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500)),
                          const SizedBox(height: 3),
                          Text('${labelize('${t['paymentMode'] ?? ''}')} · ${t['durationMonths'] ?? 0} mo · ${formatDate(t['createdAt'])}', maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5))),
                        ],
                      ),
                    ),
                    const ScTag('Paid', bg: AppColors.neutral800, fg: AppColors.neutral100, small: true),
                    if (t['receiptUrl'] != null) ...[
                      const SizedBox(width: 8),
                      ScIconButton(icon: PhosphorIconsRegular.filePdf, onTap: () => openDocument(context, '${t['receiptUrl']}', title: 'Receipt')),
                    ],
                  ],
                ),
              ),
              const SizedBox(height: 8),
            ],
        ],
      ),
    );
  }
}
