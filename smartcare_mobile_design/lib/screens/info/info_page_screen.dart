import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import '../../models/enums.dart';
import '../../sheets/form_sheets.dart';
import '../../state/app_state.dart';
import '../../theme/app_theme.dart';
import '../../widgets/common.dart';

enum InfoPageKind { firm, inquiry }

/// Generic detail screen reused for the master-admin firm & inquiry
/// details — mirrors the design's single `isInfoPage` template.
class InfoPageScreen extends StatelessWidget {
  const InfoPageScreen({super.key, required this.kind, required this.id});
  final InfoPageKind kind;
  final String id;

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    if (kind == InfoPageKind.firm) {
      final f = state.firms.firstWhere((f) => f.id == id);
      final pct = f.limit == 0 ? 0.0 : (f.used / f.limit).clamp(0, 1).toDouble();
      return Scaffold(
        appBar: AppHeader(title: f.name, subtitle: '${f.admin} · ${f.city}'),
        body: ListView(
          padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
          children: [
            ScTag(f.tier.label),
            if (f.status == FirmStatus.grace) ...[
              const SizedBox(height: 12),
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(color: AppColors.dangerGround, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.dangerLine)),
                child: Text('In grace period — renewal overdue since ${f.expiry}. Requests still go through for 7 days.', style: const TextStyle(fontSize: 12, color: AppColors.dangerFg, height: 1.4)),
              ),
            ],
            const SizedBox(height: 16),
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(children: [
                    Text('Monthly requests', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.6))),
                    const Spacer(),
                    Text('${f.used} / ${f.limit}', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500)),
                  ]),
                  const SizedBox(height: 11),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(4),
                    child: LinearProgressIndicator(value: pct, minHeight: 6, backgroundColor: AppColors.neutral800, color: AppColors.accent),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 20),
            FactCard(rows: [
              FactRow(k: 'Firm admin', v: f.admin),
              FactRow(k: 'City', v: f.city),
              FactRow(k: 'Plan', v: f.tier.label),
              FactRow(k: 'Renews', v: f.expiry),
              FactRow(k: 'Status', v: f.status == FirmStatus.active ? 'Active' : 'Grace period'),
            ]),
            const SizedBox(height: 20),
            ScButton(
              label: 'Manage subscription',
              icon: PhosphorIconsRegular.crownSimple,
              expand: true,
              onTap: () => showNewPaymentSheet(context, firmNames: [f.name], initialFirm: f.name, onCreate: (firm, amt, mode) => state.recordPayment(firm: firm, amount: amt, mode: mode)),
            ),
            const SizedBox(height: 9),
            ScButton(label: 'Send a notification', icon: PhosphorIconsRegular.megaphone, kind: ScButtonKind.secondary, expand: true, onTap: () => state.showToast('Notification queued for ${f.admin}')),
            const SizedBox(height: 9),
            ScButton(
              label: 'Sign in as this firm',
              icon: PhosphorIconsRegular.userSwitch,
              kind: ScButtonKind.secondary,
              expand: true,
              onTap: () async {
                state.showToast('Impersonating ${f.admin}');
                await Future.delayed(const Duration(milliseconds: 500));
                state.signIn(AppRole.firmAdmin);
              },
            ),
          ],
        ),
      );
    }

    final i = state.inquiries.firstWhere((i) => i.id == id);
    return Scaffold(
      appBar: AppHeader(title: i.firm, subtitle: '${i.name} · ${i.city}'),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
        children: [
          ScTag(i.status == InquiryStatus.pending ? 'Pending review' : 'Contacted'),
          const SizedBox(height: 16),
          Container(
            padding: const EdgeInsets.all(13),
            decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
            child: Text('Approving this creates the firm, its admin account and a temporary password sent by SMS.', style: TextStyle(fontSize: 12, height: 1.5, color: AppColors.textMuted(0.75))),
          ),
          const SizedBox(height: 20),
          FactCard(rows: [
            FactRow(k: 'Contact', v: i.name),
            FactRow(k: 'Email', v: i.email),
            FactRow(k: 'Phone', v: i.phone),
            FactRow(k: 'City', v: i.city),
            FactRow(k: 'Requested plan', v: i.tier.label),
            FactRow(k: 'Received', v: i.at),
          ]),
          const SizedBox(height: 20),
          ScButton(
            label: 'Approve and create the firm',
            icon: PhosphorIconsRegular.sealCheck,
            expand: true,
            onTap: () {
              state.approveInquiry(i.id);
              Navigator.of(context).pop();
            },
          ),
          const SizedBox(height: 9),
          ScButton(label: 'Mark as contacted', icon: PhosphorIconsRegular.phoneOutgoing, kind: ScButtonKind.secondary, expand: true, onTap: () => state.markInquiryContacted(i.id)),
          const SizedBox(height: 9),
          ScButton(
            label: 'Reject the inquiry',
            icon: PhosphorIconsRegular.xCircle,
            kind: ScButtonKind.danger,
            expand: true,
            onTap: () {
              state.rejectInquiry(i.id);
              Navigator.of(context).pop();
            },
          ),
        ],
      ),
    );
  }
}
