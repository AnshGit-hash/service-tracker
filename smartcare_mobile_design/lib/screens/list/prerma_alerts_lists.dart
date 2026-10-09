import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import '../../models/enums.dart';
import '../../sheets/info_sheets.dart';
import '../../state/app_state.dart';
import '../../theme/app_theme.dart';
import '../../widgets/common.dart';
import '../prerma/pre_new_screen.dart';
import '../rma/rma_detail_screen.dart';
import 'list_shell.dart';

/// Customer "Pre-RMA" tab (also reachable via firmAdmin's "Approvals" quick action).
class PreRmaListScreen extends StatelessWidget {
  const PreRmaListScreen({super.key, this.showBack = false});
  final bool showBack;

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    return ListShell(
      title: 'Pre-RMA requests',
      subtitle: 'Raise a code before you visit the shop',
      showBack: showBack,
      rows: state.prerma.map((p) => ScListRow(
            title: p.code,
            sub: '${p.product} · ${p.sn}',
            tag: ScTag(
              p.status == PreRmaStatus.approved ? 'Approved' : 'Pending',
              bg: p.status == PreRmaStatus.approved ? AppColors.accent800 : AppColors.neutral900,
              fg: p.status == PreRmaStatus.approved ? AppColors.accent100 : AppColors.textMuted(0.55),
            ),
            icon: PhosphorIconsRegular.qrCode,
            meta: '${p.prob} · ${p.at}',
            onTap: () => showPreRmaInfoSheet(
              context,
              p: p,
              onOpenRma: p.rma == null
                  ? null
                  : () {
                      Navigator.of(context).pop();
                      final match = state.rmas.where((r) => r.rma == p.rma);
                      if (match.isNotEmpty) Navigator.of(context).push(MaterialPageRoute(builder: (_) => RmaDetailScreen(rmaId: match.first.id)));
                    },
            ),
          )).toList(),
      emptyLabel: 'No pre-RMAs raised yet.',
      emptyIcon: PhosphorIconsRegular.qrCode,
      fab: ScFab(icon: PhosphorIconsRegular.plus, onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const PreNewScreen()))),
    );
  }
}

/// Notifications, shared by customer/engineer/service-centre/masterAdmin
/// tabs and reached via the bell icon for employee/firmAdmin.
class AlertsListScreen extends StatelessWidget {
  const AlertsListScreen({super.key, this.showBack = false});
  final bool showBack;

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    final unread = state.unreadAlerts;
    return ListShell(
      title: 'Notifications',
      subtitle: unread == 0 ? 'All caught up' : '$unread unread',
      showBack: showBack,
      headerActions: [
        ScIconButton(icon: PhosphorIconsRegular.checks, onTap: state.markAllAlertsRead),
      ],
      rows: state.alerts.map((a) => ScListRow(
            title: a.title,
            sub: a.sub,
            tag: a.read ? ScTag('Read', bg: AppColors.neutral900, fg: AppColors.textMuted(0.45), small: true) : const ScTag('New', small: true),
            icon: a.kind.icon,
            meta: a.read ? 'Read' : 'Unread',
            onTap: () => state.markAlertRead(a.id),
          )).toList(),
      emptyLabel: 'No notifications yet.',
      emptyIcon: PhosphorIconsRegular.bell,
    );
  }
}
