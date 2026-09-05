import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import 'firm_data.dart';
import 'more_screen.dart';
import 'tabs/challans_tab.dart';
import 'tabs/dashboard_tab.dart';
import 'tabs/employees_tab.dart';
import 'tabs/requests_tab.dart';
import 'tabs/stock_tab.dart';
import 'tabs/transactions_tab.dart';

class _TabSpec {
  const _TabSpec({required this.icon, required this.iconFilled, required this.label, required this.screen});
  final IconData icon;
  final IconData iconFilled;
  final String label;
  final Widget screen;
}

/// FirmAdmin/Employee dashboard shell — bottom-nav + `IndexedStack`,
/// mirroring the original design's `AppShell`/`_BottomNav` (5 tabs, with
/// everything that doesn't fit funneled into a "More" screen) rather than
/// the previous horizontally-scrolling 8-11 tab `TabBar`. See
/// `smartcare_mobile_design/lib/screens/shell/app_shell.dart`.
class FirmShell extends StatefulWidget {
  const FirmShell({super.key, required this.employeeMode});
  final bool employeeMode;

  @override
  State<FirmShell> createState() => _FirmShellState();
}

class _FirmShellState extends State<FirmShell> {
  late final FirmData data = FirmData(context.read<AppSession>(), employeeMode: widget.employeeMode)..fetchAll();
  int _index = 0;

  @override
  void dispose() {
    data.dispose();
    super.dispose();
  }

  List<_TabSpec> get _tabs => widget.employeeMode
      ? [
          _TabSpec(icon: PhosphorIconsRegular.squaresFour, iconFilled: PhosphorIconsFill.squaresFour, label: 'Today', screen: const DashboardTab(employeeMode: true)),
          _TabSpec(icon: PhosphorIconsRegular.clipboardText, iconFilled: PhosphorIconsFill.clipboardText, label: 'RMAs', screen: const RequestsTab()),
          _TabSpec(icon: PhosphorIconsRegular.package, iconFilled: PhosphorIconsFill.package, label: 'Stock', screen: const StockTab()),
          _TabSpec(icon: PhosphorIconsRegular.truck, iconFilled: PhosphorIconsFill.truck, label: 'Challans', screen: const ChallansTab()),
          _TabSpec(icon: PhosphorIconsRegular.dotsThreeCircle, iconFilled: PhosphorIconsFill.dotsThreeCircle, label: 'More', screen: const MoreScreen(employeeMode: true)),
        ]
      : [
          _TabSpec(icon: PhosphorIconsRegular.chartBar, iconFilled: PhosphorIconsFill.chartBar, label: 'Dash', screen: const DashboardTab(employeeMode: false)),
          _TabSpec(icon: PhosphorIconsRegular.clipboardText, iconFilled: PhosphorIconsFill.clipboardText, label: 'RMAs', screen: const RequestsTab()),
          _TabSpec(icon: PhosphorIconsRegular.usersThree, iconFilled: PhosphorIconsFill.usersThree, label: 'Team', screen: const EmployeesTab()),
          _TabSpec(icon: PhosphorIconsRegular.receipt, iconFilled: PhosphorIconsFill.receipt, label: 'Billing', screen: const TransactionsTab()),
          _TabSpec(icon: PhosphorIconsRegular.dotsThreeCircle, iconFilled: PhosphorIconsFill.dotsThreeCircle, label: 'More', screen: const MoreScreen(employeeMode: false)),
        ];

  @override
  Widget build(BuildContext context) {
    final tabs = _tabs;
    return ChangeNotifierProvider.value(
      value: data,
      child: Consumer<FirmData>(builder: (context, d, _) {
        if (d.loading && d.serviceRequests.isEmpty) {
          return const Scaffold(body: Center(child: CircularProgressIndicator()));
        }
        return Scaffold(
          body: SafeArea(
            top: false,
            child: Column(
              children: [
                Expanded(child: IndexedStack(index: _index, children: tabs.map((t) => t.screen).toList())),
                _BottomNav(tabs: tabs, index: _index, onTap: (i) => setState(() => _index = i)),
              ],
            ),
          ),
        );
      }),
    );
  }
}

class _BottomNav extends StatelessWidget {
  const _BottomNav({required this.tabs, required this.index, required this.onTap});
  final List<_TabSpec> tabs;
  final int index;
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
                      Icon(active ? t.iconFilled : t.icon, size: 22, color: active ? AppColors.accent : AppColors.textMuted(0.5)),
                      const SizedBox(height: 4),
                      Text(t.label, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 10, fontWeight: FontWeight.w500, color: active ? AppColors.accent : AppColors.textMuted(0.5))),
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
