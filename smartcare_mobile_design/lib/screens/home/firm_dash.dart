import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import '../../models/enums.dart';
import '../../state/app_state.dart';
import '../../theme/app_theme.dart';
import '../../widgets/common.dart';
import '../billing/billing_screen.dart';
import '../list/job_lists.dart';
import '../list/prerma_alerts_lists.dart';

const _kPipelineOrder = [
  RmaStatus.inForService,
  RmaStatus.goneForService,
  RmaStatus.inHouseRepair,
  RmaStatus.backFromService,
  RmaStatus.closed,
  RmaStatus.rejectedForService,
];

class FirmDash extends StatelessWidget {
  const FirmDash({super.key});

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    final firm = state.firms.firstWhere((f) => f.name == 'Zoel India');
    final openOnsite = state.jobs.where((j) => j.status != JobStatus.closed).length;
    final counts = {for (final s in _kPipelineOrder) s: state.rmas.where((r) => r.status == s).length};
    final maxCount = counts.values.fold<int>(1, (a, b) => a > b ? a : b);

    return Scaffold(
      appBar: AppHeader(
        title: 'Zoel India',
        subtitle: 'Firm admin · ${firm.tier.label}',
        showBack: false,
        actions: [ScIconButton(icon: PhosphorIconsRegular.bell, badge: state.unreadAlerts > 0 ? '${state.unreadAlerts}' : null, onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const AlertsListScreen(showBack: true))))],
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 90),
        children: [
          GridView.count(
            crossAxisCount: 2,
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            mainAxisSpacing: 9,
            crossAxisSpacing: 9,
            childAspectRatio: 1.55,
            children: [
              KpiTile(label: 'RMAs this month', value: '${firm.used}', sub: 'of ${firm.limit} allowed'),
              const KpiTile(label: 'Avg turnaround', value: '3.4 d', sub: '0.6 d faster than Aug'),
              KpiTile(label: 'Open on-site', value: '$openOnsite', sub: '1 escalated'),
              const KpiTile(label: 'Charges billed', value: '₹48,600', sub: 'Sep to date'),
            ],
          ),
          const SizedBox(height: 20),
          const SectionLabel('Pipeline'),
          ..._kPipelineOrder.map((s) {
            final c = counts[s] ?? 0;
            return Padding(
              padding: const EdgeInsets.only(bottom: 9),
              child: Row(
                children: [
                  SizedBox(width: 96, child: Text(s.label, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.6)))),
                  Expanded(
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(4),
                      child: LinearProgressIndicator(value: c / maxCount, minHeight: 10, backgroundColor: AppColors.neutral900, color: s == RmaStatus.rejectedForService ? AppColors.dangerLine : AppColors.accent),
                    ),
                  ),
                  const SizedBox(width: 10),
                  SizedBox(width: 20, child: Text('$c', textAlign: TextAlign.right, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500))),
                ],
              ),
            );
          }),
          const SizedBox(height: 18),
          Row(
            children: [
              QuickAction(icon: PhosphorIconsRegular.sealCheck, label: 'Approvals', onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const PreRmaListScreen(showBack: true)))),
              QuickAction(icon: PhosphorIconsRegular.crownSimple, label: 'Subscription', onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const BillingScreen()))),
              QuickAction(icon: PhosphorIconsRegular.houseLine, label: 'On-site', onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const OnsiteListScreen()))),
              QuickAction(icon: PhosphorIconsRegular.fileXls, label: 'Export register', onTap: () => state.showToast('Excel export queued')),
            ],
          ),
          const SizedBox(height: 22),
          const SectionLabel('Workload'),
          ...state.team.map((t) => Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(children: [
                      Expanded(child: Text('${t.name} · ${t.area}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w500))),
                      Text('${t.open} open', style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.5))),
                    ]),
                    const SizedBox(height: 6),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(3),
                      child: LinearProgressIndicator(value: (t.open / 12).clamp(0, 1).toDouble(), minHeight: 5, backgroundColor: AppColors.neutral900, color: AppColors.accent),
                    ),
                  ],
                ),
              )),
        ],
      ),
    );
  }
}
