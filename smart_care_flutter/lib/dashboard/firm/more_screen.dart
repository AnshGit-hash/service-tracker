import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../shared/edit_profile_sheet.dart';
import 'firm_data.dart';
import 'tabs/challans_tab.dart';
import 'tabs/companies_tab.dart';
import 'tabs/contacts_tab.dart';
import 'tabs/deleted_tab.dart';
import 'tabs/onsite_tab.dart';
import 'tabs/products_tab.dart';
import 'tabs/tally_tab.dart';
import 'tabs/transactions_tab.dart';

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

    return Scaffold(
      appBar: AppHeader(title: 'More', subtitle: d.session.user?.name ?? '', showBack: false),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(14, 4, 14, 24),
        children: [
          MenuRow(icon: PhosphorIconsRegular.houseLine, label: 'On-site service', sub: '${d.onSiteRequests.where((j) => !['closed', 'cancelled'].contains('${j['status']}')).length} open tickets', onTap: () => push(const OnsiteTab())),
          const SizedBox(height: 9),
          if (!employeeMode) ...[
            MenuRow(icon: PhosphorIconsRegular.receipt, label: 'Billing & transactions', sub: '${d.transactions.length} entries', onTap: () => push(const TransactionsTab())),
            const SizedBox(height: 9),
          ],
          MenuRow(icon: PhosphorIconsRegular.addressBook, label: 'Contacts', sub: '${d.contacts.length} customers and dealers', onTap: () => push(const ContactsTab())),
          const SizedBox(height: 9),
          MenuRow(icon: PhosphorIconsRegular.storefront, label: 'Products', sub: '${d.products.length} models', onTap: () => push(const ProductsTab())),
          const SizedBox(height: 9),
          MenuRow(icon: PhosphorIconsRegular.buildings, label: 'Companies', sub: '${d.companies.length} brands', onTap: () => push(const CompaniesTab())),
          const SizedBox(height: 9),
          MenuRow(icon: PhosphorIconsRegular.truck, label: 'Transport challans', sub: 'Dispatch & receive stock', onTap: () => push(const ChallansTab())),
          const SizedBox(height: 9),
          MenuRow(icon: PhosphorIconsRegular.fileXls, label: 'Tally billing search', sub: 'Search invoices by contact', onTap: () => push(const TallyTab())),
          if (!employeeMode) ...[
            const SizedBox(height: 9),
            MenuRow(icon: PhosphorIconsRegular.clockCounterClockwise, label: 'Deletion log', sub: '${d.deletionLogs.length} records deleted', onTap: () => push(const DeletedTab())),
          ],
          const SizedBox(height: 9),
          MenuRow(icon: PhosphorIconsRegular.userCircle, label: 'Profile & settings', sub: d.session.user?.email ?? '', onTap: () => showEditProfileSheet(context, d.session)),
          const SizedBox(height: 20),
          Container(height: 1, color: AppColors.divider),
          const SizedBox(height: 20),
          MenuRow(icon: PhosphorIconsRegular.signOut, label: 'Sign out', sub: 'End this session', filled: false, onTap: () => context.read<AppSession>().logout()),
        ],
      ),
    );
  }
}
