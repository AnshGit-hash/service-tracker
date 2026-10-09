import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import '../../models/enums.dart';
import '../../models/models.dart';
import '../../sheets/misc_sheets.dart';
import '../../state/app_state.dart';
import '../../theme/app_theme.dart';
import '../../widgets/common.dart';
import '../auth/track_screen.dart';
import '../prerma/pre_new_screen.dart';
import '../rma/rma_detail_screen.dart';

class CustomerHome extends StatelessWidget {
  const CustomerHome({super.key});

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    final mine = state.rmas.where((r) => r.mine).toList();
    final active = mine.where((r) => r.status != RmaStatus.closed).toList();
    final Rma? lead = active.isNotEmpty ? active.first : null;

    return Scaffold(
      appBar: AppHeader(
        title: 'Hello, ${state.me.name.split(' ').first}',
        subtitle: state.me.orgLine,
        showBack: false,
        actions: [ScIconButton(icon: PhosphorIconsRegular.bell, badge: state.unreadAlerts > 0 ? '${state.unreadAlerts}' : null, onTap: () => state.showToast('Open the Alerts tab to see notifications'))],
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 90),
        children: [
          if (lead != null) _ActiveRepairCard(rma: lead) else const EmptyState(icon: PhosphorIconsRegular.checkCircle, text: 'No active repairs right now.'),
          const SizedBox(height: 20),
          Row(
            children: [
              QuickAction(icon: PhosphorIconsRegular.magnifyingGlass, label: 'Track a code', onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const TrackScreen()))),
              QuickAction(icon: PhosphorIconsRegular.notePencil, label: 'New pre-RMA', onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const PreNewScreen()))),
              QuickAction(icon: PhosphorIconsRegular.phoneCall, label: 'Call front desk', onTap: () => state.showToast('Calling +91 712 2445566')),
              QuickAction(
                icon: PhosphorIconsRegular.chatCircleDots,
                label: 'WhatsApp update',
                onTap: lead == null
                    ? null
                    : () => showShareSheet(context, subject: lead.rma, preview: '${lead.rma} is now "${lead.status.label}". — SmartCare', onSend: (t) => state.showToast('Sent to $t')),
              ),
            ],
          ),
          const SizedBox(height: 22),
          const SectionLabel('In progress'),
          if (active.isEmpty)
            const EmptyState(icon: PhosphorIconsRegular.tray, text: 'Nothing in progress.')
          else
            ...active.map((r) => Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Material(
                    color: AppColors.surface,
                    borderRadius: BorderRadius.circular(AppRadius.md),
                    child: InkWell(
                      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => RmaDetailScreen(rmaId: r.id))),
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
                                  Text(r.rma, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500)),
                                  const SizedBox(height: 3),
                                  Text(r.products.map((p) => p.name).join(', '), maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5))),
                                ],
                              ),
                            ),
                            ScTag.rma(r.status),
                          ],
                        ),
                      ),
                    ),
                  ),
                )),
          const SizedBox(height: 22),
          const InfoBanner(icon: PhosphorIconsRegular.bellRinging, text: "Push alerts are on. You'll be notified at every status change and when your item is ready."),
        ],
      ),
    );
  }
}

class _ActiveRepairCard extends StatelessWidget {
  const _ActiveRepairCard({required this.rma});
  final Rma rma;

  @override
  Widget build(BuildContext context) {
    final idx = rma.status.flowIndex.clamp(0, 4);
    final pct = idx / 4;
    final note = rma.timeline.isNotEmpty ? rma.timeline.first : null;
    return Material(
      color: Colors.transparent,
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => RmaDetailScreen(rmaId: rma.id))),
        child: Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: AppColors.accent700),
            gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [AppColors.accent900, AppColors.surface]),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(children: [
                Text('ACTIVE REPAIR', style: TextStyle(fontSize: 10, letterSpacing: 1.2, color: AppColors.accent400, fontWeight: FontWeight.w600)),
                const Spacer(),
                Text('${rma.allUnits.length} item${rma.allUnits.length == 1 ? '' : 's'}', style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.5))),
              ]),
              const SizedBox(height: 10),
              Text(rma.rma, style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w500, letterSpacing: -0.3)),
              const SizedBox(height: 4),
              ScTag.rma(rma.status),
              if (note != null) ...[
                const SizedBox(height: 10),
                Text(note.note, maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.7), height: 1.4)),
                const SizedBox(height: 3),
                Text(note.at, style: TextStyle(fontSize: 10.5, color: AppColors.textMuted(0.4))),
              ],
              const SizedBox(height: 14),
              ClipRRect(borderRadius: BorderRadius.circular(3), child: LinearProgressIndicator(value: pct, minHeight: 5, backgroundColor: AppColors.neutral800, color: AppColors.accent)),
            ],
          ),
        ),
      ),
    );
  }
}
