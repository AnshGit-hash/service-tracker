import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/dynamic_form_sheet.dart';
import '../shared/edit_profile_sheet.dart';
import 'master_admin_data.dart';
import 'reset_password_sheet.dart';
import 'tabs/inquiries_tab.dart';
import 'tabs/organizations_tab.dart';
import 'tabs/users_tab.dart';

/// MasterAdmin dashboard shell: 5 tabs (Inquiries · Firms · Service
/// Centres · Firm Admins · Customers), a stat strip, and global actions
/// (refresh, reset-any-user-password, profile, logout).
///
/// Deliberate fix vs. the original: only the Firms tab gets an "Add firm"
/// FAB. The original also showed an "Add Firm Admin" FAB on the Firm
/// Admins tab that opened the *exact same* create-firm dialog — there is
/// no backend endpoint to add a second admin to an *existing* firm (only
/// `POST /api/auth/register`, which always creates a new firm), so that
/// second FAB always silently created a whole new firm. Removed rather
/// than preserved, per your "fix obvious bugs" call.
class MasterAdminShell extends StatefulWidget {
  const MasterAdminShell({super.key});
  @override
  State<MasterAdminShell> createState() => _MasterAdminShellState();
}

class _MasterAdminShellState extends State<MasterAdminShell> {
  late final MasterAdminData data = MasterAdminData(context.read<AppSession>())..fetchAll();
  int _tab = 0;

  @override
  void dispose() {
    data.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return ChangeNotifierProvider.value(
      value: data,
      child: DefaultTabController(
        length: 5,
        child: Builder(builder: (context) {
          return Scaffold(
            appBar: AppBar(
              backgroundColor: AppColors.bg,
              surfaceTintColor: Colors.transparent,
              automaticallyImplyLeading: false,
              titleSpacing: 18,
              title: const Text('SmartCare admin', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w500)),
              actions: [
                ScIconButton(icon: PhosphorIconsRegular.lockKey, onTap: () => showResetAnyUserPasswordSheet(context, data)),
                const SizedBox(width: 8),
                ScIconButton(icon: PhosphorIconsRegular.userCircle, onTap: () => showEditProfileSheet(context, context.read<AppSession>())),
                const SizedBox(width: 8),
                ScIconButton(icon: PhosphorIconsRegular.signOut, onTap: () => context.read<AppSession>().logout()),
                const SizedBox(width: 8),
              ],
              bottom: TabBar(
                isScrollable: true,
                labelColor: AppColors.accent,
                unselectedLabelColor: AppColors.textMuted(0.5),
                indicatorColor: AppColors.accent,
                labelStyle: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500),
                onTap: (i) => setState(() => _tab = i),
                tabs: const [Tab(text: 'Inquiries'), Tab(text: 'Firms'), Tab(text: 'Service centres'), Tab(text: 'Firm admins'), Tab(text: 'Customers')],
              ),
            ),
            floatingActionButton: _tab == 1
                ? FloatingActionButton(backgroundColor: AppColors.accent, foregroundColor: Colors.white, onPressed: () => _createOrg(context, 'firmAdmin'), child: const Icon(PhosphorIconsRegular.plus))
                : _tab == 2
                    ? FloatingActionButton(backgroundColor: AppColors.accent, foregroundColor: Colors.white, onPressed: () => _createOrg(context, 'service-center'), child: const Icon(PhosphorIconsRegular.plus))
                    : null,
            body: Consumer<MasterAdminData>(builder: (context, d, _) {
              if (d.loading && d.firms.isEmpty && d.inquiries.isEmpty) return const Center(child: CircularProgressIndicator());
              return Column(
                children: [
                  Padding(
                    padding: const EdgeInsets.fromLTRB(14, 12, 14, 0),
                    child: Row(children: [
                      Expanded(child: KpiTile(label: 'Firms', value: '${d.firms.length}', sub: '${d.serviceCenters.length} service centres')),
                      const SizedBox(width: 9),
                      Expanded(child: KpiTile(label: 'Admins', value: '${d.admins.length}', sub: '${d.customers.length} customers')),
                      const SizedBox(width: 9),
                      Expanded(child: KpiTile(label: 'Pending', value: '${d.inquiries.where((i) => i['status'] == 'pending').length}', sub: 'inquiries')),
                    ]),
                  ),
                  const SizedBox(height: 10),
                  Expanded(
                    child: RefreshIndicator(
                      onRefresh: d.fetchAll,
                      child: const TabBarView(children: [
                        InquiriesTab(),
                        OrganizationsTab(isServiceCenter: false),
                        OrganizationsTab(isServiceCenter: true),
                        UsersTab(kind: 'admins'),
                        UsersTab(kind: 'customers'),
                      ]),
                    ),
                  ),
                ],
              );
            }),
          );
        }),
      ),
    );
  }

  Future<void> _createOrg(BuildContext context, String role) async {
    final body = await showDynamicFormSheet(context, title: role == 'firmAdmin' ? 'Add firm' : 'Add service centre', submitLabel: 'Create', fields: [
      const FieldSpec('firmName', 'Firm name', required: true),
      const FieldSpec('firmEmail', 'Firm email', required: true),
      const FieldSpec('firmPhone', 'Firm phone', required: true),
      const FieldSpec('address', 'Address'),
      const FieldSpec('website', 'Website'),
      const FieldSpec('adminName', 'Admin name', required: true),
      const FieldSpec('adminEmail', 'Admin email', required: true),
      const FieldSpec('adminPhone', 'Admin phone', required: true),
      const FieldSpec('password', 'Password', required: true, obscure: true),
    ]);
    if (body == null) return;
    await data.send('POST', '/api/auth/register', body: {...body, 'role': role}, success: 'Account created.');
  }
}
