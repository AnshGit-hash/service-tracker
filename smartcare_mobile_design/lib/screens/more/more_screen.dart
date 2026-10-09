import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import '../../models/enums.dart';
import '../../sheets/form_sheets.dart';
import '../../state/app_state.dart';
import '../../widgets/common.dart';
import '../list/job_lists.dart';
import '../list/prerma_alerts_lists.dart';
import '../list/stock_challan_lists.dart';
import '../profile/profile_screen.dart';
import '../serial/serial_search_screen.dart';
import '../sync/sync_screen.dart';

class MoreScreen extends StatelessWidget {
  const MoreScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    final isFirmAdmin = state.role == AppRole.firmAdmin;

    void push(Widget screen) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));

    return Scaffold(
      appBar: AppHeader(title: 'More', subtitle: '${state.me.name} · ${state.me.sub}', showBack: false),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(14, 4, 14, 24),
        children: [
          MenuRow(icon: PhosphorIconsRegular.houseLine, label: 'On-site service', sub: '${state.jobs.where((j) => j.status != JobStatus.closed).length} open tickets', onTap: () => push(const OnsiteListScreen())),
          const SizedBox(height: 9),
          MenuRow(
            icon: PhosphorIconsRegular.addressBook,
            label: 'Contacts',
            sub: '${state.contacts.length} customers and dealers',
            onTap: () => showNewMemberSheet(
              context,
              title: 'Add contact',
              subtitle: 'Customer or dealer',
              submitLabel: 'Save contact',
              onCreate: (name, phone, role, area) => state.showToast('Contact saved · $name'),
            ),
          ),
          const SizedBox(height: 9),
          MenuRow(icon: PhosphorIconsRegular.storefront, label: 'Products & companies', sub: '${state.catalog.length} models · 3 brands', onTap: () => state.showToast('Catalogue browser coming soon')),
          const SizedBox(height: 9),
          MenuRow(icon: PhosphorIconsRegular.swap, label: 'Replacement stock', sub: '1 free unit on the shelf', onTap: () => push(const StockListScreen())),
          const SizedBox(height: 9),
          MenuRow(icon: PhosphorIconsRegular.receipt, label: 'Tally billing search', sub: 'Invoices from the connected company', onTap: () => state.showToast('Tally integration not connected in this demo')),
          if (isFirmAdmin) ...[
            const SizedBox(height: 9),
            MenuRow(icon: PhosphorIconsRegular.clockCounterClockwise, label: 'Deletion log', sub: 'Audit trail of deleted records', onTap: () => state.showToast('4 records deleted in the last 30 days')),
          ],
          const SizedBox(height: 9),
          MenuRow(icon: PhosphorIconsRegular.scan, label: 'Find by serial', sub: 'Scan or type a serial number', onTap: () => push(const SerialSearchScreen())),
          const SizedBox(height: 9),
          MenuRow(
            icon: PhosphorIconsRegular.cloudArrowUp,
            label: 'Offline queue',
            sub: state.queue.isEmpty ? 'Everything synced' : '${state.queue.length} waiting',
            onTap: () => push(const SyncScreen()),
          ),
          const SizedBox(height: 9),
          MenuRow(
            icon: PhosphorIconsRegular.bell,
            label: 'Notifications',
            sub: state.unreadAlerts == 0 ? 'All caught up' : '${state.unreadAlerts} unread',
            onTap: () => push(const AlertsListScreen(showBack: true)),
          ),
          const SizedBox(height: 9),
          MenuRow(icon: PhosphorIconsRegular.userCircle, label: 'Profile & settings', sub: state.me.name, onTap: () => push(const ProfileScreen())),
        ],
      ),
    );
  }
}
