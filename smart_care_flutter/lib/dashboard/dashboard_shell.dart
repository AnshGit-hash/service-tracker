import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/session.dart';
import 'branch/branch_shell.dart';
import 'coming_soon_screen.dart';
import 'customer/customer_home.dart';
import 'engineer/engineer_home.dart';
import 'firm/firm_shell.dart';
import 'master_admin/master_admin_shell.dart';
import 'shared/access_notice.dart';
import 'service_center/service_center_home.dart';

/// Role dispatch — exact role strings from the backend (see
/// API_REFERENCE.md §1 / CURRENT_ARCHITECTURE.md §1): masterAdmin,
/// firmAdmin, employee, branchManager (an on-site service center's manager), customer,
/// service-center, engineer.
class DashboardShell extends StatelessWidget {
  const DashboardShell({super.key});

  @override
  Widget build(BuildContext context) {
    final session = context.watch<AppSession>();
    final role = session.user?.role ?? 'customer';
    // The firm's access ended while signed in: back to the neutral blocked screen.
    if (session.isBlocked && role != 'masterAdmin') return const BlockedAccessScreen();
    // Single-firm owner: the firm-admin shell (the server role `owner` is mapped to firmAdmin; isOwner marks it).
    if (session.user?.isOwner ?? false) return const FirmShell(employeeMode: false);
    switch (role) {
      case 'customer':
        return const CustomerHome();
      case 'firmAdmin':
        return const FirmShell(employeeMode: false);
      case 'employee':
        return const FirmShell(employeeMode: true);
      case 'branchManager':
        return const BranchShell();
      case 'engineer':
        return const EngineerHome();
      case 'service-center':
        return const ServiceCenterHome();
      case 'masterAdmin':
        return const MasterAdminShell();
      default:
        return const ComingSoonScreen();
    }
  }
}
