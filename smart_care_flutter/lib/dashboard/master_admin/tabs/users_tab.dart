import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../../../widgets/dynamic_form_sheet.dart';
import '../master_admin_data.dart';

/// Shared card list for Firm Admins and Customers — same shape, different
/// `kind` path segment (`admins` / `customers`).
class UsersTab extends StatefulWidget {
  const UsersTab({super.key, required this.kind});
  final String kind; // 'admins' | 'customers'
  @override
  State<UsersTab> createState() => _UsersTabState();
}

class _UsersTabState extends State<UsersTab> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true;

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final d = context.watch<MasterAdminData>();
    final list = widget.kind == 'admins' ? d.admins : d.customers;
    if (list.isEmpty) {
      return EmptyState(icon: PhosphorIconsRegular.user, text: 'No ${widget.kind} yet.');
    }
    return ListView.separated(
      padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
      itemCount: list.length,
      separatorBuilder: (_, _) => const SizedBox(height: 9),
      itemBuilder: (context, i) {
        final u = list[i];
        final active = u['status'] != 'inactive';
        return ScListRow(
          title: '${u['name'] ?? ''}',
          sub: '${u['phone'] ?? u['email'] ?? ''}',
          tag: ScTag(active ? 'Active' : 'Inactive', bg: active ? AppColors.accent800 : AppColors.neutral900, fg: active ? AppColors.accent100 : AppColors.textMuted(0.5), small: true),
          icon: PhosphorIconsRegular.user,
          meta: '${u['firmName'] ?? ''}',
          onTap: () => _edit(d, u),
        );
      },
    );
  }

  Future<void> _edit(MasterAdminData d, Map<String, dynamic> u) async {
    final body = await showDynamicFormSheet(context, title: 'Edit ${widget.kind == 'admins' ? 'firm admin' : 'customer'}', submitLabel: 'Save', initial: {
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
    await d.send('PUT', '/api/master-admin/${widget.kind}/$id', body: {'name': body['name'], 'email': body['email'], 'phone': body['phone']}, success: null, refresh: false);
    if ((body['password'] ?? '').isNotEmpty) {
      await d.send('PUT', '/api/master-admin/${widget.kind}/$id/password', body: {'password': body['password']}, success: null, refresh: false);
    }
    await d.send('PUT', '/api/master-admin/${widget.kind}/$id/status', body: {'status': body['status']}, success: 'Updated.');
  }
}
