import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import '../../models/enums.dart';
import '../../state/app_state.dart';
import '../../theme/app_theme.dart';
import '../../widgets/common.dart';
import '../billing/billing_screen.dart';
import '../home/customer_home.dart';
import '../home/employee_home.dart';
import '../home/firm_dash.dart';
import '../list/admin_lists.dart';
import '../list/job_lists.dart';
import '../list/prerma_alerts_lists.dart';
import '../list/rma_lists.dart';
import '../list/stock_challan_lists.dart';
import '../more/more_screen.dart';
import '../profile/profile_screen.dart';
import '../route/route_screen.dart';
import '../serial/serial_search_screen.dart';
import '../sync/sync_screen.dart';

class _TabSpec {
  const _TabSpec({required this.icon, required this.iconFilled, required this.label, required this.screen, this.badge = false});
  final IconData icon;
  final IconData iconFilled;
  final String label;
  final Widget screen;
  final bool badge;
}

class AppShell extends StatefulWidget {
  const AppShell({super.key});
  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell> {
  int _index = 0;
  AppRole? _lastRole;

  List<_TabSpec> _buildTabs(AppRole role) {
    switch (role) {
      case AppRole.customer:
        return [
          _TabSpec(icon: PhosphorIconsRegular.house, iconFilled: PhosphorIconsFill.house, label: 'Home', screen: const CustomerHome()),
          _TabSpec(icon: PhosphorIconsRegular.clipboardText, iconFilled: PhosphorIconsFill.clipboardText, label: 'My repairs', screen: const MyRepairsListScreen()),
          _TabSpec(icon: PhosphorIconsRegular.qrCode, iconFilled: PhosphorIconsFill.qrCode, label: 'Pre-RMA', screen: const PreRmaListScreen()),
          _TabSpec(icon: PhosphorIconsRegular.bell, iconFilled: PhosphorIconsFill.bell, label: 'Alerts', screen: const AlertsListScreen(), badge: true),
          _TabSpec(icon: PhosphorIconsRegular.userCircle, iconFilled: PhosphorIconsFill.userCircle, label: 'Profile', screen: const ProfileScreen(showBack: false)),
        ];
      case AppRole.employee:
        return [
          _TabSpec(icon: PhosphorIconsRegular.squaresFour, iconFilled: PhosphorIconsFill.squaresFour, label: 'Today', screen: const EmployeeHome()),
          _TabSpec(icon: PhosphorIconsRegular.clipboardText, iconFilled: PhosphorIconsFill.clipboardText, label: 'RMAs', screen: const RequestsListScreen()),
          _TabSpec(icon: PhosphorIconsRegular.package, iconFilled: PhosphorIconsFill.package, label: 'Stock', screen: const StockListScreen()),
          _TabSpec(icon: PhosphorIconsRegular.truck, iconFilled: PhosphorIconsFill.truck, label: 'Challans', screen: const ChallansListScreen()),
          _TabSpec(icon: PhosphorIconsRegular.dotsThreeCircle, iconFilled: PhosphorIconsFill.dotsThreeCircle, label: 'More', screen: const MoreScreen()),
        ];
      case AppRole.engineer:
        return [
          _TabSpec(icon: PhosphorIconsRegular.wrench, iconFilled: PhosphorIconsFill.wrench, label: 'Jobs', screen: const JobsListScreen()),
          _TabSpec(icon: PhosphorIconsRegular.mapTrifold, iconFilled: PhosphorIconsFill.mapTrifold, label: 'Route', screen: const RouteScreen(showBack: false)),
          _TabSpec(icon: PhosphorIconsRegular.bell, iconFilled: PhosphorIconsFill.bell, label: 'Alerts', screen: const AlertsListScreen(), badge: true),
          _TabSpec(icon: PhosphorIconsRegular.userCircle, iconFilled: PhosphorIconsFill.userCircle, label: 'Profile', screen: const ProfileScreen(showBack: false)),
        ];
      case AppRole.serviceCenter:
        return [
          _TabSpec(icon: PhosphorIconsRegular.handshake, iconFilled: PhosphorIconsFill.handshake, label: 'Queue', screen: const QueueListScreen()),
          _TabSpec(icon: PhosphorIconsRegular.scan, iconFilled: PhosphorIconsFill.scan, label: 'By serial', screen: const SerialSearchScreen()),
          _TabSpec(icon: PhosphorIconsRegular.bell, iconFilled: PhosphorIconsFill.bell, label: 'Alerts', screen: const AlertsListScreen(), badge: true),
          _TabSpec(icon: PhosphorIconsRegular.userCircle, iconFilled: PhosphorIconsFill.userCircle, label: 'Profile', screen: const ProfileScreen(showBack: false)),
        ];
      case AppRole.firmAdmin:
        return [
          _TabSpec(icon: PhosphorIconsRegular.chartBar, iconFilled: PhosphorIconsFill.chartBar, label: 'Dash', screen: const FirmDash()),
          _TabSpec(icon: PhosphorIconsRegular.clipboardText, iconFilled: PhosphorIconsFill.clipboardText, label: 'RMAs', screen: const RequestsListScreen()),
          _TabSpec(icon: PhosphorIconsRegular.usersThree, iconFilled: PhosphorIconsFill.usersThree, label: 'Team', screen: const TeamListScreen()),
          _TabSpec(icon: PhosphorIconsRegular.receipt, iconFilled: PhosphorIconsFill.receipt, label: 'Billing', screen: const BillingScreen()),
          _TabSpec(icon: PhosphorIconsRegular.dotsThreeCircle, iconFilled: PhosphorIconsFill.dotsThreeCircle, label: 'More', screen: const MoreScreen()),
        ];
      case AppRole.masterAdmin:
        return [
          _TabSpec(icon: PhosphorIconsRegular.tray, iconFilled: PhosphorIconsFill.tray, label: 'Inquiries', screen: const InquiriesListScreen()),
          _TabSpec(icon: PhosphorIconsRegular.buildings, iconFilled: PhosphorIconsFill.buildings, label: 'Firms', screen: const FirmsListScreen()),
          _TabSpec(icon: PhosphorIconsRegular.wallet, iconFilled: PhosphorIconsFill.wallet, label: 'Payments', screen: const PaymentsListScreen()),
          _TabSpec(icon: PhosphorIconsRegular.bell, iconFilled: PhosphorIconsFill.bell, label: 'Alerts', screen: const AlertsListScreen(), badge: true),
          _TabSpec(icon: PhosphorIconsRegular.userCircle, iconFilled: PhosphorIconsFill.userCircle, label: 'Profile', screen: const ProfileScreen(showBack: false)),
        ];
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    final role = state.role!;
    if (_lastRole != role) {
      _lastRole = role;
      _index = 0;
    }
    final tabs = _buildTabs(role);
    final queueCount = state.queue.length;
    final showOffline = !state.online || queueCount > 0;

    return Scaffold(
      body: SafeArea(
        top: false,
        child: Column(
          children: [
            Expanded(child: IndexedStack(index: _index, children: tabs.map((t) => t.screen).toList())),
            if (showOffline)
              Padding(
                padding: const EdgeInsets.only(bottom: 6),
                child: OfflineBar(count: queueCount, onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const SyncScreen()))),
              ),
            _BottomNav(
              tabs: tabs,
              index: _index,
              unread: state.unreadAlerts,
              onTap: (i) => setState(() => _index = i),
            ),
          ],
        ),
      ),
    );
  }
}

class _BottomNav extends StatelessWidget {
  const _BottomNav({required this.tabs, required this.index, required this.unread, required this.onTap});
  final List<_TabSpec> tabs;
  final int index;
  final int unread;
  final ValueChanged<int> onTap;

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: const BoxDecoration(color: AppColors.bg, border: Border(top: BorderSide(color: AppColors.divider, width: 1))),
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Row(
        children: List.generate(tabs.length, (i) {
          final t = tabs[i];
          final active = i == index;
          return Expanded(
            child: Material(
              color: Colors.transparent,
              child: InkWell(
                onTap: () => onTap(i),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Stack(
                        clipBehavior: Clip.none,
                        children: [
                          Icon(active ? t.iconFilled : t.icon, size: 22, color: active ? AppColors.accent : AppColors.textMuted(0.5)),
                          if (t.badge && unread > 0)
                            Positioned(
                              top: -3,
                              right: -6,
                              child: Container(width: 7, height: 7, decoration: const BoxDecoration(color: AppColors.accent, shape: BoxShape.circle)),
                            ),
                        ],
                      ),
                      const SizedBox(height: 4),
                      Text(t.label, style: TextStyle(fontSize: 10, fontWeight: FontWeight.w500, color: active ? AppColors.accent : AppColors.textMuted(0.5))),
                    ],
                  ),
                ),
              ),
            ),
          );
        }),
      ),
    );
  }
}
