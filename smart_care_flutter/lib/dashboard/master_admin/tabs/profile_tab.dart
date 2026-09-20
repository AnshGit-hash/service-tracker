import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../../shared/profile_screen.dart';
import '../master_admin_data.dart';
import '../reset_password_sheet.dart';

/// Master admin Profile: an overview of what the platform holds (the stat
/// strip the old top-tab layout kept on every screen), plus the
/// master-only "reset any user's password" tool.
class MasterProfileTab extends StatelessWidget {
  const MasterProfileTab({super.key});

  @override
  Widget build(BuildContext context) {
    final d = context.watch<MasterAdminData>();
    final pending = d.inquiries.where((i) => i['status'] == 'pending').length;
    return ProfileScreen(
      top: [
        const SizedBox(height: 20),
        const SectionLabel('Platform overview'),
        Row(children: [
          Expanded(child: KpiTile(label: 'Firms', value: '${d.firms.length}', sub: '${d.serviceCenters.length} centres')),
          const SizedBox(width: 9),
          Expanded(child: KpiTile(label: 'Admins', value: '${d.admins.length}', sub: '${d.customers.length} ${d.customers.length == 1 ? 'customer' : 'customers'}')),
        ]),
        const SizedBox(height: 9),
        Row(children: [
          Expanded(child: KpiTile(label: 'Pending', value: '$pending', sub: 'inquiries')),
          const SizedBox(width: 9),
          Expanded(child: KpiTile(label: 'Inquiries', value: '${d.inquiries.length}', sub: 'all time')),
        ]),
      ],
      menu: [
        MenuRow(
          icon: PhosphorIconsRegular.lockKey,
          label: 'Reset any user password',
          sub: 'Search a user and set a new password',
          onTap: () => showResetAnyUserPasswordSheet(context, d),
        ),
      ],
    );
  }
}
