import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../../../widgets/dynamic_form_sheet.dart';
import '../master_admin_data.dart';
import '../reset_password_sheet.dart';

/// Firm admins and customers in one place, switched by a filter — same shape,
/// different `kind` path segment (`admins` / `customers`) on the backend.
class UsersTab extends StatefulWidget {
  const UsersTab({super.key});
  @override
  State<UsersTab> createState() => _UsersTabState();
}

class _UsersTabState extends State<UsersTab> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true;

  static const _kinds = ['Firm admins', 'Customers'];
  final _query = TextEditingController();
  String _kindLabel = _kinds.first;

  String get _kind => _kindLabel == 'Customers' ? 'customers' : 'admins';

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final d = context.watch<MasterAdminData>();
    final all = _kind == 'admins' ? d.admins : d.customers;
    final q = _query.text.trim().toLowerCase();
    final list = q.isEmpty ? all : all.where((u) => ['name', 'phone', 'email', 'firmName'].any((k) => '${u[k] ?? ''}'.toLowerCase().contains(q))).toList();

    return Scaffold(
      appBar: AppHeader(
        title: 'People',
        subtitle: '${d.admins.length} firm ${d.admins.length == 1 ? 'admin' : 'admins'} · ${d.customers.length} ${d.customers.length == 1 ? 'customer' : 'customers'}',
        showBack: false,
        actions: [ScIconButton(icon: PhosphorIconsRegular.lockKey, onTap: () => showResetAnyUserPasswordSheet(context, d))],
      ),
      body: RefreshIndicator(
        onRefresh: d.fetchAll,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.fromLTRB(14, 2, 14, 24),
          children: [
            ScSearchBar(controller: _query, hint: 'Name, phone or firm', onChanged: (_) => setState(() {})),
            const SizedBox(height: 10),
            FilterChips(options: _kinds, value: _kindLabel, onChanged: (v) => setState(() => _kindLabel = v)),
            const SizedBox(height: 12),
            if (list.isEmpty)
              EmptyState(icon: PhosphorIconsRegular.user, text: all.isEmpty ? 'No ${_kindLabel.toLowerCase()} yet.' : 'No matches')
            else
              for (final u in list) ...[_row(d, u), const SizedBox(height: 9)],
          ],
        ),
      ),
    );
  }

  Widget _row(MasterAdminData d, Map<String, dynamic> u) {
    final active = u['status'] != 'inactive';
    final firm = '${u['firmName'] ?? ''}'.trim();
    return ScListRow(
      title: '${u['name'] ?? ''}',
      sub: '${u['phone'] ?? u['email'] ?? ''}',
      tag: ScTag(active ? 'Active' : 'Inactive', bg: active ? AppColors.neutral800 : Colors.transparent, fg: active ? AppColors.neutral100 : AppColors.neutral500, small: true),
      icon: firm.isEmpty ? PhosphorIconsRegular.user : PhosphorIconsRegular.buildings,
      meta: firm.isEmpty ? '${u['email'] ?? '—'}' : firm,
      onTap: () => _edit(d, u),
    );
  }

  Future<void> _edit(MasterAdminData d, Map<String, dynamic> u) async {
    final body = await showDynamicFormSheet(context, title: 'Edit ${_kind == 'admins' ? 'firm admin' : 'customer'}', submitLabel: 'Save', initial: {
      'name': '${u['name'] ?? ''}',
      'email': '${u['email'] ?? ''}',
      'phone': '${u['phone'] ?? ''}',
      'status': '${u['status'] ?? 'active'}',
    }, fields: const [
      FieldSpec('name', 'Name', required: true),
      FieldSpec('email', 'Email', required: true),
      FieldSpec('phone', 'Phone'),
      FieldSpec('password', 'New password (optional)', obscure: true),
      FieldSpec('status', 'Status', options: ['active', 'inactive']),
    ]);
    if (body == null) return;
    final id = recordId(u);
    await d.send('PUT', '/api/master-admin/$_kind/$id', body: {'name': body['name'], 'email': body['email'], 'phone': body['phone']}, success: null, refresh: false);
    if ((body['password'] ?? '').isNotEmpty) {
      await d.send('PUT', '/api/master-admin/$_kind/$id/password', body: {'password': body['password']}, success: null, refresh: false);
    }
    await d.send('PUT', '/api/master-admin/$_kind/$id/status', body: {'status': body['status']}, success: 'Updated.');
  }
}
