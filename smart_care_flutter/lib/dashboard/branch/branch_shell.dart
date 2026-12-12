import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/alerts.dart';
import '../../core/offline_queue.dart';
import '../../core/session.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/bottom_nav.dart';
import '../../widgets/common.dart';
import '../../widgets/polling_host.dart';
import '../firm/firm_alerts.dart';
import '../firm/firm_data.dart';
import '../firm/firm_shell.dart';
import '../firm/tabs/employees_tab.dart';
import '../firm/tabs/onsite_tab.dart';
import '../shared/alerts_screen.dart';
import '../shared/edit_profile_sheet.dart';
import '../shared/offline_queue_screen.dart';
import 'branch_home_tab.dart';
import 'branch_stock_screen.dart';
import 'branch_transfers_screen.dart';
import '../shared/sign_out.dart';

/// The shell for an on-site service center's manager: its tickets, its engineers and its own stock.
/// It reuses the firm's on-site list and team screens; the server already limits both to this center.
class BranchShell extends StatefulWidget {
  const BranchShell({super.key});

  @override
  State<BranchShell> createState() => _BranchShellState();
}

class _BranchShellState extends State<BranchShell> {
  late final FirmData data = FirmData(context.read<AppSession>(), employeeMode: false, branchMode: true)..fetchAll();
  int _index = 0;

  @override
  void dispose() {
    data.dispose();
    super.dispose();
  }

  // A center's tabs follow the firm's modules: tickets need On-Site Service, the team is Engineers and the
  // shelf is Branches and Transfers. (A firm with Branches off cannot sign a manager in at all; this is the
  // defence for a switch made while they are.)
  List<NavSpec> get _tabs {
    final s = data.session;
    final tickets = s.canUse('on-site');
    return [
        NavSpec(icon: PhosphorIconsRegular.squaresFour, iconFilled: PhosphorIconsFill.squaresFour, label: 'Today', screen: BranchHomeTab(onSeeTickets: tickets ? () => setState(() => _index = 1) : null)),
        if (tickets) NavSpec(icon: PhosphorIconsRegular.houseLine, iconFilled: PhosphorIconsFill.houseLine, label: 'Tickets', screen: const OnsiteTab()),
        if (s.canUse('engineers')) NavSpec(icon: PhosphorIconsRegular.usersThree, iconFilled: PhosphorIconsFill.usersThree, label: 'Team', screen: const EmployeesTab()),
        if (s.canUse('branches')) NavSpec(icon: PhosphorIconsRegular.package, iconFilled: PhosphorIconsFill.package, label: 'Stock', screen: const BranchStockScreen()),
        NavSpec(icon: PhosphorIconsRegular.dotsThreeCircle, iconFilled: PhosphorIconsFill.dotsThreeCircle, label: 'More', screen: const _BranchMore()),
    ];
  }

  @override
  Widget build(BuildContext context) {
    context.watch<AppSession>();
    final tabs = _tabs;
    if (_index >= tabs.length) _index = tabs.length - 1;
    return ChangeNotifierProvider.value(
      value: data,
      child: Consumer<FirmData>(builder: (context, d, _) {
        if (d.loading && d.onSiteRequests.isEmpty) {
          return const Scaffold(body: Center(child: CircularProgressIndicator()));
        }
        return PollingHost(
          every: const Duration(minutes: 3),
          onTick: () => d.reload(['onSite']),
          child: NavShell(
            tabs: tabs,
            index: _index,
            onTap: (i) => setState(() => _index = i),
            onAlertArrival: () => d.reload(['onSite']),
            banner: d.errors.isEmpty ? null : FirmLoadErrorBanner(data: d),
          ),
        );
      }),
    );
  }
}

class _BranchMore extends StatelessWidget {
  const _BranchMore();

  @override
  Widget build(BuildContext context) {
    final d = context.watch<FirmData>();
    final unread = context.watch<AlertsStore>().unread;
    final queued = context.watch<OfflineQueue>().count;
    return Scaffold(
      appBar: AppHeader(title: 'More', subtitle: d.session.user?.name ?? '', showBack: false),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(14, 4, 14, 24),
        children: [
          MenuRow(
            icon: PhosphorIconsRegular.bell,
            label: 'Alerts',
            sub: unread > 0 ? '$unread unread' : 'All caught up',
            onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => AlertsScreen(onOpen: (ctx, alert) => openFirmAlert(ctx, d, alert)))),
          ),
          const SizedBox(height: 9),
          if (d.session.canUse('branches')) ...[
            MenuRow(
              icon: PhosphorIconsRegular.truck,
              label: 'Transfers',
              sub: 'Parts and units to and from the firm',
              onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const BranchTransfersScreen())),
            ),
            const SizedBox(height: 9),
          ],
          MenuRow(
            icon: PhosphorIconsRegular.cloudArrowUp,
            label: 'Offline queue',
            sub: queued == 0 ? 'Everything synced' : '$queued waiting',
            onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const OfflineQueueScreen())),
          ),
          const SizedBox(height: 9),
          MenuRow(icon: PhosphorIconsRegular.userCircle, label: 'Profile & settings', sub: d.session.user?.email ?? '', onTap: () => showEditProfileSheet(context, d.session)),
          const SizedBox(height: 20),
          const FadeRule(alpha: 0.16),
          const SizedBox(height: 20),
          MenuRow(icon: PhosphorIconsRegular.signOut, label: 'Sign out', sub: 'End this session', filled: false, onTap: () => confirmSignOut(context, context.read<AppSession>())),
        ],
      ),
    );
  }
}
