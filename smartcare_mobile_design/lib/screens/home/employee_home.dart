import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import '../../models/enums.dart';
import '../../state/app_state.dart';
import '../../widgets/common.dart';
import '../challan/challan_detail_screen.dart';
import '../list/job_lists.dart';
import '../list/list_shell.dart';
import '../list/rma_lists.dart';
import '../scanner/scanner_overlay.dart';
import '../wizard/new_rma_wizard.dart';

class EmployeeHome extends StatelessWidget {
  const EmployeeHome({super.key});

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    final today = state.rmas.where((r) => r.created == '04 Sep 2026').length;
    final underRepair = state.rmas.where((r) => r.status == RmaStatus.inHouseRepair).length;
    final ready = state.rmas.where((r) => r.status == RmaStatus.backFromService).toList();
    final needsChallan = state.rmas.where((r) => r.status == RmaStatus.inForService).toList();
    final attention = [...ready, ...needsChallan];

    return Scaffold(
      appBar: AppHeader(
        title: 'Today',
        subtitle: '${state.me.name} · ${state.me.orgLine}',
        showBack: false,
        actions: [
          ScIconButton(icon: PhosphorIconsRegular.magnifyingGlass, onTap: () => state.showToast('Open the RMAs tab to search')),
          ScIconButton(icon: PhosphorIconsRegular.bell, badge: state.unreadAlerts > 0 ? '${state.unreadAlerts}' : null, onTap: () => state.showToast('Open More → Notifications')),
        ],
      ),
      floatingActionButton: ScFab(icon: PhosphorIconsRegular.plus, onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const NewRmaWizard()))),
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
              KpiTile(label: 'Logged today', value: '$today', sub: '2 warranty'),
              KpiTile(label: 'Under repair', value: '$underRepair', sub: 'bench + centre'),
              KpiTile(label: 'Ready to hand over', value: '${ready.length}', sub: 'call customer'),
              const KpiTile(label: 'Collected', value: '₹2,050', sub: 'cash + UPI'),
            ],
          ),
          const SizedBox(height: 18),
          Row(
            children: [
              QuickAction(icon: PhosphorIconsRegular.plus, label: 'New RMA', onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const NewRmaWizard()))),
              QuickAction(
                icon: PhosphorIconsRegular.scan,
                label: 'Scan serial',
                onTap: () async {
                  final r = await openScanner(context);
                  if (r != null) state.showToast('Serial $r matched RMA 2026-ZOL4471');
                },
              ),
              QuickAction(icon: PhosphorIconsRegular.arrowDownLeft, label: 'Receive challan', onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ChallanDetailScreen(challanId: 'c3')))),
              QuickAction(icon: PhosphorIconsRegular.houseLine, label: 'On-site tickets', onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const OnsiteListScreen()))),
            ],
          ),
          const SizedBox(height: 22),
          const SectionLabel('Needs your attention'),
          if (attention.isEmpty)
            const EmptyState(icon: PhosphorIconsRegular.checkCircle, text: 'Nothing needs attention right now.')
          else
            ...attention.map((r) => Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: rmaRow(context, r),
                )),
        ],
      ),
    );
  }
}
