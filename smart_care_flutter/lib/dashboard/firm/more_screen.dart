import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/sheet_scaffold.dart';
import '../../core/alerts.dart';
import '../../core/offline_queue.dart';
import '../branch/branch_stock_screen.dart';
import '../branch/branch_transfers_screen.dart';
import '../shared/alerts_screen.dart';
import '../shared/edit_profile_sheet.dart';
import '../shared/offline_queue_screen.dart';
import 'firm_alerts.dart';
import 'firm_data.dart';
import 'tabs/challans_tab.dart';
import 'tabs/companies_tab.dart';
import 'tabs/contacts_tab.dart';
import 'tabs/deleted_tab.dart';
import 'installations_tab.dart';
import 'tabs/onsite_tab.dart';
import 'tabs/products_tab.dart';
import 'tabs/tally_tab.dart';
import '../shared/sign_out.dart';

/// Overflow menu for everything that doesn't fit in the bottom nav's five
/// slots — mirrors the original design's `MoreScreen` (a plain `MenuRow`
/// list), each entry pushing its tab as a full screen with `FirmData`
/// re-provided (a route pushed on the app's Navigator doesn't inherit a
/// provider declared inside the shell it was pushed from).
class MoreScreen extends StatelessWidget {
  const MoreScreen({super.key, required this.employeeMode});
  final bool employeeMode;

  @override
  Widget build(BuildContext context) {
    final d = context.watch<FirmData>();
    void push(Widget screen) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChangeNotifierProvider.value(value: d, child: screen)));
    // A row shows when the firm has the module on and the person's permissions allow it.
    // Off modules leave no row, gap or placeholder.
    final session = context.watch<AppSession>();
    bool canSee(String key) => session.canUse(key);

    return Scaffold(
      appBar: AppHeader(title: 'More', subtitle: d.session.user?.name ?? '', showBack: false),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(14, 4, 14, 24),
        children: [
          MenuRow(
            icon: PhosphorIconsRegular.bell,
            label: 'Alerts',
            sub: context.watch<AlertsStore>().unread > 0 ? '${context.watch<AlertsStore>().unread} unread' : 'All caught up',
            onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => AlertsScreen(onOpen: (ctx, alert) => openFirmAlert(ctx, d, alert)))),
          ),
          const SizedBox(height: 9),
          if (canSee('on-site')) ...[
            MenuRow(icon: PhosphorIconsRegular.houseLine, label: 'On-site service', sub: '${d.onSiteRequests.where((j) => !['closed', 'cancelled'].contains('${j['status']}')).length} open tickets', onTap: () => push(const OnsiteTab())),
            const SizedBox(height: 9),
          ],
          if (canSee('on-site') && canSee('branches') && d.branches.isNotEmpty) ...[
            MenuRow(icon: PhosphorIconsRegular.package, label: 'Service center stock', sub: 'Parts and units on each center\'s shelf', onTap: () => _openCenterStock(context, d)),
            const SizedBox(height: 9),
            MenuRow(icon: PhosphorIconsRegular.truck, label: 'Center transfers', sub: 'Stock sent to and returned from the centers', onTap: () => push(const BranchTransfersScreen())),
            const SizedBox(height: 9),
          ],
          if (canSee('installation')) ...[
            // Uses AppSession directly (not FirmData), so no provider re-wrap needed here.
            MenuRow(icon: PhosphorIconsRegular.wrench, label: 'Installation', sub: 'Schedule, assign, bill, complete', onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const InstallationsTab()))),
            const SizedBox(height: 9),
          ],
          if (canSee('contacts')) ...[
            MenuRow(icon: PhosphorIconsRegular.addressBook, label: 'Contacts', sub: '${d.contacts.length} customers and dealers', onTap: () => push(const ContactsTab())),
            const SizedBox(height: 9),
          ],
          if (canSee('products')) ...[
            MenuRow(icon: PhosphorIconsRegular.storefront, label: 'Products', sub: '${d.products.length} models', onTap: () => push(const ProductsTab())),
            const SizedBox(height: 9),
          ],
          if (canSee('companies')) ...[
            MenuRow(icon: PhosphorIconsRegular.buildings, label: 'Companies', sub: '${d.companies.length} brands', onTap: () => push(const CompaniesTab())),
            const SizedBox(height: 9),
          ],
          // Challans is already a tab for the employee, so only the admin needs the shortcut.
          if (!employeeMode && canSee('transport-challans')) ...[
            MenuRow(icon: PhosphorIconsRegular.truck, label: 'Transport challans', sub: 'Dispatch & receive stock', onTap: () => push(const ChallansTab())),
            const SizedBox(height: 9),
          ],
          if (canSee('tally-billing')) ...[
            MenuRow(icon: PhosphorIconsRegular.fileXls, label: 'Tally billing search', sub: 'Search invoices by contact', onTap: () => push(const TallyTab())),
            const SizedBox(height: 9),
          ],
          if (!employeeMode && canSee('deleted-logs')) ...[
            MenuRow(icon: PhosphorIconsRegular.clockCounterClockwise, label: 'Deletion log', sub: '${d.deletionLogs.length} records deleted', onTap: () => push(const DeletedTab())),
            const SizedBox(height: 9),
          ],
          MenuRow(
            icon: PhosphorIconsRegular.cloudArrowUp,
            label: 'Offline queue',
            sub: context.watch<OfflineQueue>().count == 0 ? 'Everything synced' : '${context.watch<OfflineQueue>().count} waiting',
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

/// With one service center, straight to its stock; otherwise ask which one.
Future<void> _openCenterStock(BuildContext context, FirmData d) async {
  final centers = d.branches.where((b) => '${b['status'] ?? 'active'}' != 'inactive').toList();
  final list = centers.isEmpty ? d.branches : centers;
  Map<String, dynamic>? chosen = list.length == 1 ? list.first : null;
  chosen ??= await showScSheet<Map<String, dynamic>>(
      context,
      title: 'Which service center?',
      child: Column(
        children: [
          for (final b in list)
            Material(
              type: MaterialType.transparency,
              child: ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text('${b['name']}', style: const TextStyle(fontSize: 14.5)),
                subtitle: Text([if ('${b['code'] ?? ''}'.isNotEmpty) '${b['code']}', if ('${b['city'] ?? ''}'.isNotEmpty) '${b['city']}'].join(' · '), style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.55))),
                trailing: const Icon(PhosphorIconsRegular.caretRight, size: 16),
                onTap: () => Navigator.of(context).pop(b),
              ),
            ),
        ],
      ),
    );
  if (chosen == null || !context.mounted) return;
  final center = chosen;
  await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChangeNotifierProvider.value(value: d, child: BranchStockScreen(branchId: '${center['id'] ?? center['_id']}', branchName: '${center['name']}'))));
}
