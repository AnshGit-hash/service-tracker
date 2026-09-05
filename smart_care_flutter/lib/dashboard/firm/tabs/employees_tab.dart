import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../../../widgets/dynamic_form_sheet.dart';
import '../firm_data.dart';

class EmployeesTab extends StatefulWidget {
  const EmployeesTab({super.key});
  @override
  State<EmployeesTab> createState() => _EmployeesTabState();
}

class _EmployeesTabState extends State<EmployeesTab> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true;

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final d = context.watch<FirmData>();

    return Scaffold(
      appBar: const AppHeader(title: 'Team'),
      floatingActionButton: FloatingActionButton(
        backgroundColor: AppColors.accent,
        foregroundColor: Colors.white,
        onPressed: () => _create(d),
        child: const Icon(PhosphorIconsRegular.userPlus),
      ),
      body: d.employees.isEmpty
          ? const EmptyState(icon: PhosphorIconsRegular.usersThree, text: 'No employees yet.')
          : ListView.separated(
              padding: const EdgeInsets.fromLTRB(14, 10, 14, 90),
              itemCount: d.employees.length,
              separatorBuilder: (_, _) => const SizedBox(height: 9),
              itemBuilder: (context, i) {
                final e = d.employees[i];
                final active = e['status'] != 'inactive';
                return ScListRow(
                  title: '${e['name'] ?? ''}',
                  sub: '${e['email'] ?? ''}',
                  tag: ScTag(active ? 'Active' : 'Inactive', bg: active ? AppColors.accent800 : AppColors.neutral900, fg: active ? AppColors.accent100 : AppColors.textMuted(0.5), small: true),
                  icon: PhosphorIconsRegular.user,
                  meta: '${e['phone'] ?? ''}',
                  onTap: () => _edit(d, e),
                );
              },
            ),
    );
  }

  Future<void> _create(FirmData d) async {
    final body = await showDynamicFormSheet(context, title: 'Add employee', submitLabel: 'Add', fields: const [
      FieldSpec('name', 'Name', required: true),
      FieldSpec('email', 'Email', required: true),
      FieldSpec('password', 'Password', required: true, obscure: true),
      FieldSpec('phone', 'Phone'),
    ]);
    if (body != null) await d.send('POST', '/api/firm-admin/employees', body: body, success: 'Employee added.');
  }

  Future<void> _edit(FirmData d, Map<String, dynamic> e) async {
    final body = await showDynamicFormSheet(context, title: 'Edit employee', submitLabel: 'Save', initial: {
      'name': '${e['name'] ?? ''}',
      'email': '${e['email'] ?? ''}',
      'phone': '${e['phone'] ?? ''}',
      'status': '${e['status'] ?? 'active'}',
    }, fields: const [
      FieldSpec('name', 'Name', required: true),
      FieldSpec('email', 'Email', required: true),
      FieldSpec('phone', 'Phone'),
      FieldSpec('password', 'New password (optional)', obscure: true),
      FieldSpec('status', 'Status', options: ['active', 'inactive']),
    ]);
    if (body == null) return;
    final id = e['id'] ?? e['_id'];
    await d.send('PUT', '/api/firm-admin/employees/$id', body: {'name': body['name'], 'email': body['email'], 'phone': body['phone']}, success: null, refresh: false);
    if ((body['password'] ?? '').isNotEmpty) {
      await d.send('PUT', '/api/firm-admin/employees/$id/password', body: {'password': body['password']}, success: null, refresh: false);
    }
    await d.send('PUT', '/api/firm-admin/employees/$id/status', body: {'status': body['status']}, success: 'Employee updated.');
  }
}
