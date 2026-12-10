import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/bottom_nav.dart';
import '../../widgets/polling_host.dart';
import 'firm_data.dart';
import 'more_screen.dart';
import 'tabs/challans_tab.dart';
import 'tabs/dashboard_tab.dart';
import 'tabs/employees_tab.dart';
import 'tabs/requests_tab.dart';
import 'tabs/stock_tab.dart';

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

  // A tab shows when the firm has its module on AND the person's permissions allow it
  // (AppSession.canUse; the module keys are the website's per-tab keys, lib/permissions.ts).
  bool _canSee(String key) => data.session.canUse(key);

  List<NavSpec> get _tabs => widget.employeeMode
      ? [
          NavSpec(
            icon: PhosphorIconsRegular.squaresFour,
            iconFilled: PhosphorIconsFill.squaresFour,
            label: 'Today',
            // Index 1 is only actually "RMAs" when that tab exists (right after
            // this one) — omit the shortcut entirely otherwise rather than jump
            // to whatever tab happens to land there instead.
            screen: DashboardTab(employeeMode: true, onSeeRequests: _canSee('service-requests') ? () => setState(() => _index = 1) : null),
          ),
          if (_canSee('service-requests')) NavSpec(icon: PhosphorIconsRegular.clipboardText, iconFilled: PhosphorIconsFill.clipboardText, label: 'RMAs', screen: const RequestsTab()),
          if (_canSee('stock')) NavSpec(icon: PhosphorIconsRegular.package, iconFilled: PhosphorIconsFill.package, label: 'Stock', screen: const StockTab()),
          if (_canSee('transport-challans')) NavSpec(icon: PhosphorIconsRegular.truck, iconFilled: PhosphorIconsFill.truck, label: 'Challans', screen: const ChallansTab()),
          NavSpec(icon: PhosphorIconsRegular.dotsThreeCircle, iconFilled: PhosphorIconsFill.dotsThreeCircle, label: 'More', screen: const MoreScreen(employeeMode: true)),
        ]
      : [
          NavSpec(icon: PhosphorIconsRegular.chartBar, iconFilled: PhosphorIconsFill.chartBar, label: 'Dash', screen: const DashboardTab(employeeMode: false)),
          if (_canSee('service-requests')) NavSpec(icon: PhosphorIconsRegular.clipboardText, iconFilled: PhosphorIconsFill.clipboardText, label: 'RMAs', screen: const RequestsTab()),
          // Team holds employees and engineers: it stays while either module is on.
          if (_canSee('employees') || _canSee('engineers')) NavSpec(icon: PhosphorIconsRegular.usersThree, iconFilled: PhosphorIconsFill.usersThree, label: 'Team', screen: const EmployeesTab()),
          NavSpec(icon: PhosphorIconsRegular.dotsThreeCircle, iconFilled: PhosphorIconsFill.dotsThreeCircle, label: 'More', screen: const MoreScreen(employeeMode: false)),
        ];

  @override
  Widget build(BuildContext context) {
    // Rebuild when the firm's switches change, so a module turned off vanishes within the refresh window.
    context.watch<AppSession>();
    final tabs = _tabs;
    // A tab that disappeared must not leave the bar pointing past the end.
    if (_index >= tabs.length) _index = tabs.length - 1;
    return ChangeNotifierProvider.value(
      value: data,
      child: Consumer<FirmData>(builder: (context, d, _) {
        if (d.loading && d.serviceRequests.isEmpty) {
          return const Scaffold(body: Center(child: CircularProgressIndicator()));
        }
        // Refresh in the background so new work shows up without pulling to
        // refresh, and straight away when a notification arrives.
        return PollingHost(
          every: const Duration(minutes: 3),
          onTick: () => d.reload(['requests', 'onSite']),
          child: NavShell(tabs: tabs, index: _index, onTap: (i) => setState(() => _index = i), onAlertArrival: () => d.reload(['requests', 'onSite']), banner: d.errors.isEmpty ? null : FirmLoadErrorBanner(data: d)),
        );
      }),
    );
  }
}


/// Shown when one or more lists failed to load, so an empty screen is never
/// mistaken for "no data". Retries only the sections that failed.
class FirmLoadErrorBanner extends StatelessWidget {
  const FirmLoadErrorBanner({super.key, required this.data});
  final FirmData data;

  @override
  Widget build(BuildContext context) {
    final first = data.errors.values.first;
    return SafeArea(
      bottom: false,
      child: Container(
        margin: const EdgeInsets.fromLTRB(14, 6, 14, 4),
        padding: const EdgeInsets.fromLTRB(12, 9, 6, 9),
        decoration: BoxDecoration(color: AppColors.dangerGround, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.dangerLine)),
        child: Row(
          children: [
            const Icon(PhosphorIconsRegular.warningCircle, size: 18, color: AppColors.dangerText),
            const SizedBox(width: 9),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(data.errorSummary ?? '', maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500, color: AppColors.dangerFg)),
                  Text(first, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 10.5, color: AppColors.dangerFg.withValues(alpha: 0.7))),
                ],
              ),
            ),
            TextButton(
              onPressed: data.retryFailed,
              style: TextButton.styleFrom(foregroundColor: AppColors.dangerFg, minimumSize: const Size(0, 32), padding: const EdgeInsets.symmetric(horizontal: 10)),
              child: const Text('Retry', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600)),
            ),
          ],
        ),
      ),
    );
  }
}
