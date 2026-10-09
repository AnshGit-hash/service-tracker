import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import '../../models/enums.dart';
import '../../sheets/form_sheets.dart';
import '../../sheets/info_sheets.dart';
import '../../state/app_state.dart';
import '../../theme/app_theme.dart';
import '../../widgets/common.dart';

const _kFeatures = [
  'Unlimited engineers and employees',
  'On-site module with OTP closure',
  'Transport challans and Tally sync',
  'WhatsApp status notifications',
];

class BillingScreen extends StatelessWidget {
  const BillingScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    final firm = state.firms.firstWhere((f) => f.name == 'Zoel India');
    final pct = firm.limit == 0 ? 0.0 : (firm.used / firm.limit).clamp(0, 1).toDouble();
    final firmPayments = state.payments.where((p) => p.firm == 'Zoel India').toList();

    return Scaffold(
      appBar: AppHeader(title: 'Billing', subtitle: '${firm.tier.label} · renews ${firm.expiry}', showBack: false),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
        children: [
          Container(
            padding: const EdgeInsets.all(15),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: AppColors.accent700),
              gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [AppColors.accent900, AppColors.surface]),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(children: [
                  const Icon(PhosphorIconsRegular.crownSimple, size: 18, color: AppColors.accent400),
                  const SizedBox(width: 8),
                  Text('CURRENT PLAN', style: TextStyle(fontSize: 10, letterSpacing: 1.2, color: AppColors.accent400)),
                ]),
                const SizedBox(height: 12),
                const Text('Advanced', style: TextStyle(fontSize: 25, fontWeight: FontWeight.w500, letterSpacing: -0.3)),
                const SizedBox(height: 4),
                Text('₹42,000 / year · renews ${firm.expiry}', style: TextStyle(fontSize: 12.5, color: AppColors.textMuted(0.6))),
                const SizedBox(height: 16),
                ClipRRect(borderRadius: BorderRadius.circular(3), child: LinearProgressIndicator(value: pct, minHeight: 5, backgroundColor: AppColors.neutral800, color: AppColors.accent)),
                const SizedBox(height: 8),
                Text('${firm.used} / ${firm.limit} requests', style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.5))),
              ],
            ),
          ),
          const SizedBox(height: 14),
          ..._kFeatures.map((f) => Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Padding(padding: EdgeInsets.only(top: 2), child: Icon(PhosphorIconsRegular.check, size: 15, color: AppColors.accent)),
                    const SizedBox(width: 9),
                    Expanded(child: Text(f, style: TextStyle(fontSize: 12.5, color: AppColors.textMuted(0.7)))),
                  ],
                ),
              )),
          const SizedBox(height: 12),
          ScButton(
            label: 'Renew for another year',
            icon: PhosphorIconsRegular.crownSimple,
            expand: true,
            onTap: () => showNewPaymentSheet(context, firmNames: ['Zoel India'], initialFirm: 'Zoel India', onCreate: (firm2, amt, mode) => state.recordPayment(firm: firm2, amount: amt, mode: mode, desc: 'Advanced plan · annual')),
          ),
          const SizedBox(height: 9),
          ScButton(label: 'Raise the monthly limit', icon: PhosphorIconsRegular.trendUp, kind: ScButtonKind.secondary, expand: true, onTap: () => state.showToast('Request sent to SmartCare Ops')),
          const SizedBox(height: 24),
          const SectionLabel('Payment history'),
          ...firmPayments.map((p) => Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Material(
                  color: AppColors.surface,
                  borderRadius: BorderRadius.circular(AppRadius.md),
                  child: InkWell(
                    onTap: () => showPaymentInfoSheet(context, p: p, toast: (m) => state.showToast(m)),
                    borderRadius: BorderRadius.circular(AppRadius.md),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 12),
                      decoration: BoxDecoration(borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
                      child: Row(
                        children: [
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(p.desc, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500)),
                                const SizedBox(height: 3),
                                Text('₹${p.amount} · ${p.at}', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5))),
                              ],
                            ),
                          ),
                          ScTag(p.status == PaymentStatus.paid ? 'Paid' : 'Pending', bg: p.status == PaymentStatus.paid ? AppColors.accent800 : AppColors.neutral900, fg: p.status == PaymentStatus.paid ? AppColors.accent100 : AppColors.textMuted(0.5)),
                        ],
                      ),
                    ),
                  ),
                ),
              )),
        ],
      ),
    );
  }
}
