import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/session.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/bottom_nav.dart';
import '../../widgets/polling_host.dart';
import '../shared/error_retry.dart';
import 'master_admin_data.dart';
import 'tabs/inquiries_tab.dart';
import 'tabs/organizations_tab.dart';
import 'tabs/profile_tab.dart';
import 'tabs/users_tab.dart';

/// MasterAdmin dashboard shell — the design's bottom-nav layout:
/// Inquiries · Firms · Centres · People · Profile.
///
/// Every screen the old top-tab version had is still here (Firm admins and
/// Customers now live under People as a filter; reset-any-user-password,
/// edit-profile and sign-out moved into Profile).
///
/// Deliberate fix vs. the original web app: only Firms / Centres get an
/// "Add" FAB. The original also showed an "Add Firm Admin" FAB on the Firm
/// Admins tab that opened the *exact same* create-firm dialog — there is no
/// backend endpoint to add a second admin to an *existing* firm (only
/// `POST /api/auth/register`, which always creates a new firm), so that
/// second FAB always silently created a whole new firm.
class MasterAdminShell extends StatefulWidget {
  const MasterAdminShell({super.key});
  @override
  State<MasterAdminShell> createState() => _MasterAdminShellState();
}

class _MasterAdminShellState extends State<MasterAdminShell> {
  late final MasterAdminData data = MasterAdminData(context.read<AppSession>())..fetchAll();
  int _index = 0;

  @override
  void dispose() {
    data.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return ChangeNotifierProvider.value(
      value: data,
      child: Consumer<MasterAdminData>(builder: (context, d, _) {
        final empty = d.firms.isEmpty && d.inquiries.isEmpty && d.admins.isEmpty;
        if (d.loading && empty) return const Scaffold(body: Center(child: CircularProgressIndicator()));
        if (d.error != null && empty) return Scaffold(body: Center(child: ErrorRetry(message: d.error!, onRetry: d.fetchAll)));
        final pending = d.inquiries.where((i) => i['status'] == 'pending').length;
        final tabs = [
          NavSpec(icon: PhosphorIconsRegular.tray, iconFilled: PhosphorIconsFill.tray, label: 'Inquiries', badge: pending > 0 ? '$pending' : null, screen: const InquiriesTab()),
          NavSpec(icon: PhosphorIconsRegular.buildings, iconFilled: PhosphorIconsFill.buildings, label: 'Firms', screen: const OrganizationsTab(isServiceCenter: false)),
          NavSpec(icon: PhosphorIconsRegular.handshake, iconFilled: PhosphorIconsFill.handshake, label: 'Centres', screen: const OrganizationsTab(isServiceCenter: true)),
          NavSpec(icon: PhosphorIconsRegular.usersThree, iconFilled: PhosphorIconsFill.usersThree, label: 'People', screen: const UsersTab()),
          NavSpec(icon: PhosphorIconsRegular.user, iconFilled: PhosphorIconsFill.user, label: 'Profile', screen: const MasterProfileTab()),
        ];
        return PollingHost(
          every: const Duration(minutes: 3),
          onTick: d.fetchAll,
          child: NavShell(tabs: tabs, index: _index, onTap: (i) => setState(() => _index = i), onAlertArrival: d.fetchAll),
        );
      }),
    );
  }
}
