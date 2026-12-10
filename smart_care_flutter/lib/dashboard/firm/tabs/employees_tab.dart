import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/modules.dart';
import '../../../core/onsite_branch.dart';
import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../../../widgets/dynamic_form_sheet.dart';
import '../../../widgets/sheet_scaffold.dart';
import '../firm_data.dart';
import '../../shared/access_notice.dart';

/// The firm's Team: employees and field engineers in one list, filtered by
/// role. Both are accounts the firm admin creates and can deactivate; they
/// live behind different endpoints (`/api/firm-admin/employees` and
/// `/api/firm-admin/engineers`), so create/edit branch on the role.
///
/// A service center's manager ([FirmData.branchMode]) sees only that center's engineers. The
/// firm admin can say which team an engineer belongs to: the firm's own, or one of its centers.
class EmployeesTab extends StatefulWidget {
  const EmployeesTab({super.key});
  @override
  State<EmployeesTab> createState() => _EmployeesTabState();
}

/// One row in the merged list.
typedef _Member = ({Map<String, dynamic> data, bool engineer});

class _EmployeesTabState extends State<EmployeesTab> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true;

  static const _firmFilters = ['All', 'Employees', 'Engineers', 'Inactive'];
  static const _centerFilters = ['All', 'Inactive'];
  static const _ownTeam = "Firm's own engineers";
  static const _onSiteCreate = 'on-site-create';

  /// The permission keys the picker offers: only modules the firm has on (core/modules.dart holds the
  /// full list, mirroring lib/permissions.ts). `undefined`/absent permissions on the server means legacy
  /// full access, which the website's forms also show as "everything checked".
  List<(String, String)> _offeredPermissions(FirmData d) => [for (final m in kEmployeePermissionModules) if (d.session.moduleOn(m.$1)) m];
  final _query = TextEditingController();
  String _filter = 'All';

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final d = context.watch<FirmData>();
    final hasEmployees = !d.branchMode && d.session.moduleOn('employees');
    final hasEngineers = d.session.moduleOn('engineers');
    final all = <_Member>[
      if (hasEmployees) for (final e in d.employees) (data: e, engineer: false),
      if (hasEngineers) for (final e in d.engineers) (data: e, engineer: true),
    ];
    final q = _query.text.trim().toLowerCase();
    final list = all.where((m) {
      final inactive = m.data['status'] == 'inactive';
      switch (_filter) {
        case 'Employees':
          if (m.engineer) return false;
        case 'Engineers':
          if (!m.engineer) return false;
        case 'Inactive':
          if (!inactive) return false;
      }
      return q.isEmpty || ['name', 'email', 'phone', 'area', 'pincode'].any((k) => '${m.data[k] ?? ''}'.toLowerCase().contains(q));
    }).toList();
    final failed = d.errors.containsKey('employees') || d.errors.containsKey('engineers');
    final engineerCount = '${d.engineers.length} ${d.engineers.length == 1 ? 'engineer' : 'engineers'}';

    return Scaffold(
      appBar: AppHeader(
        title: 'Team',
        subtitle: [
          if (hasEmployees) '${d.employees.length} ${d.employees.length == 1 ? 'employee' : 'employees'}',
          if (hasEngineers) engineerCount,
        ].join(' · '),
        showBack: false,
      ),
      floatingActionButton: WriteFab(
        onPressed: () => _add(d),
        child: const Icon(PhosphorIconsRegular.userPlus),
      ),
      body: RefreshIndicator(
        onRefresh: () => d.reload(['employees', 'engineers']),
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.fromLTRB(14, 2, 14, 90),
          children: [
            if (all.isNotEmpty) ...[
              ScSearchBar(controller: _query, hint: 'Name, phone or area', onChanged: (_) => setState(() {})),
              const SizedBox(height: 10),
              FilterChips(options: d.branchMode ? _centerFilters : [for (final f in _firmFilters) if ((f != 'Employees' || hasEmployees) && (f != 'Engineers' || hasEngineers)) f], value: _filter, onChanged: (v) => setState(() => _filter = v)),
              const SizedBox(height: 12),
            ],
            if (list.isEmpty)
              EmptyState(
                icon: PhosphorIconsRegular.usersThree,
                text: all.isNotEmpty
                    ? 'No accounts match.'
                    : failed
                        ? "Couldn't load the team. Pull down to retry."
                        : d.branchMode
                            ? 'No engineers yet. Tap + to add the first one.'
                            : 'No team members yet.',
              )
            else
              for (final m in list) ...[_row(d, m), const SizedBox(height: 9)],
          ],
        ),
      ),
    );
  }

  Widget _row(FirmData d, _Member m) {
    final e = m.data;
    final active = e['status'] != 'inactive';
    final where = [e['area'], e['pincode']].where((v) => '${v ?? ''}'.trim().isNotEmpty).join(' · ');
    final detail = m.engineer ? (where.isNotEmpty ? where : '${e['address'] ?? ''}') : '${e['email'] ?? ''}';
    // The firm sees which team an engineer is on; a center's manager only sees their own.
    final team = m.engineer && !d.branchMode && d.branches.isNotEmpty ? ('${e['branchName'] ?? ''}'.isEmpty ? 'Firm team' : '${e['branchName']}') : '';
    final open = (e['activeJobCount'] as num?)?.toInt() ?? 0;
    return ScListRow(
      title: '${e['name'] ?? ''}',
      sub: [m.engineer ? 'Engineer' : 'Employee', if (team.isNotEmpty) team, if (detail.trim().isNotEmpty) detail].join(' · '),
      tag: ScTag(active ? 'Active' : 'Inactive', bg: active ? AppColors.neutral800 : Colors.transparent, fg: active ? AppColors.neutral100 : AppColors.neutral500, small: true),
      icon: m.engineer ? PhosphorIconsRegular.wrench : PhosphorIconsRegular.phone,
      meta: '${e['phone'] ?? ''}',
      flag: m.engineer && open > 0 ? '$open open' : null,
      onTap: () => m.engineer ? _engineerActions(d, e) : _editEmployee(d, e),
    );
  }

  // ---- add -----------------------------------------------------------------

  Future<void> _add(FirmData d) async {
    // A role filter already says what's being added; otherwise ask. A center only has engineers.
    final hasEmployees = !d.branchMode && d.session.moduleOn('employees');
    final hasEngineers = d.session.moduleOn('engineers');
    // Only what the firm has: with one kind switched off there is nothing to choose between.
    final kind = d.branchMode || (hasEngineers && !hasEmployees)
        ? 'engineer'
        : (hasEmployees && !hasEngineers)
            ? 'employee'
            : _filter == 'Engineers' ? 'engineer' : _filter == 'Employees' ? 'employee' : await _pickKind();
    if (kind == null || !mounted) return;
    if (kind == 'engineer') {
      await _createEngineer(d);
    } else {
      await _createEmployee(d);
    }
  }

  Future<String?> _pickKind() {
    return showScSheet<String>(
      context,
      title: 'Add to the team',
      subtitle: 'Employee or field engineer',
      child: Column(
        children: [
          MenuRow(icon: PhosphorIconsRegular.user, label: 'Employee', sub: 'Front desk — logs and updates RMAs', onTap: () => Navigator.of(context).pop('employee')),
          const SizedBox(height: 8),
          MenuRow(icon: PhosphorIconsRegular.wrench, label: 'Engineer', sub: 'Field work — assigned on-site jobs', onTap: () => Navigator.of(context).pop('engineer')),
        ],
      ),
    );
  }

  Future<void> _createEmployee(FirmData d) async {
    final body = await showDynamicFormSheet(context, title: 'Add employee', submitLabel: 'Add', fields: const [
      FieldSpec('name', 'Name', required: true),
      FieldSpec('email', 'Email', required: true),
      FieldSpec('password', 'Password', required: true, obscure: true),
      FieldSpec('phone', 'Phone'),
    ]);
    if (body == null || !mounted) return;
    // All offered modules checked by default, same as the website's create form.
    final permissions = await _pickPermissions(d, initial: [for (final m in _offeredPermissions(d)) m.$1]);
    if (permissions == null) return;
    await d.send('POST', '/api/firm-admin/employees', body: {...body, 'permissions': permissions}, success: 'Employee added.', reloadKeys: ['employees']);
  }

  Future<void> _createEngineer(FirmData d) async {
    final teams = _teamChoices(d, null);
    final body = await showDynamicFormSheet(
      context,
      title: 'Add engineer',
      submitLabel: 'Add',
      initial: teams == null ? const {} : {'team': _ownTeam},
      fields: _engineerFields(creating: true, teams: teams, onSite: d.session.moduleOn('on-site')),
    );
    if (body == null) return;
    await d.send('POST', '/api/firm-admin/engineers', body: _engineerBody(body, teams, onSite: d.session.moduleOn('on-site')), success: 'Engineer added.', reloadKeys: ['engineers']);
  }

  // ---- edit ----------------------------------------------------------------

  Future<void> _editEmployee(FirmData d, Map<String, dynamic> e) async {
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
    if (body == null || !mounted) return;
    // Absent permissions on a legacy account means full access — shown as
    // "everything checked" here too, same as the website's edit form.
    final existing = (e['permissions'] as List?)?.map((p) => '$p').toList();
    // Keys of modules that are off are neither shown nor sent: the server keeps what is stored for them
    // (sending one would be refused with MODULE_NOT_ENABLED).
    final permissions = await _pickPermissions(d, initial: existing ?? [for (final m in _offeredPermissions(d)) m.$1]);
    if (permissions == null) return;
    final id = e['id'] ?? e['_id'];
    // Stop at the first failed step so its real error stays on screen and
    // "Employee updated." is only shown when every step actually saved.
    final saved = await d.send('PUT', '/api/firm-admin/employees/$id', body: {'name': body['name'], 'email': body['email'], 'phone': body['phone'], 'permissions': permissions}, success: null, refresh: false);
    if (!saved) return;
    if ((body['password'] ?? '').isNotEmpty) {
      final pwOk = await d.send('PUT', '/api/firm-admin/employees/$id/password', body: {'password': body['password']}, success: null, refresh: false);
      if (!pwOk) {
        await d.reload(['employees']); // the details above did save
        return;
      }
    }
    final statusOk = await d.send('PUT', '/api/firm-admin/employees/$id/status', body: {'status': body['status']}, success: 'Employee updated.', reloadKeys: ['employees']);
    if (!statusOk) await d.reload(['employees']);
  }

  /// Module-access checklist, chip-toggle style like every other multi-select
  /// in this app. Returns null if the sheet was dismissed without saving.
  Future<List<String>?> _pickPermissions(FirmData d, {required List<String> initial}) {
    final offered = _offeredPermissions(d);
    final offeredKeys = {for (final m in offered) m.$1};
    final selected = {...initial.where(offeredKeys.contains)};
    return showScSheet<List<String>>(
      context,
      title: 'Module access',
      subtitle: 'Which tabs this employee can use. Uncheck any they shouldn\'t see.',
      child: StatefulBuilder(builder: (context, setState) {
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: offered.map((perm) {
                final (key, label) = perm;
                final sel = selected.contains(key);
                return Material(
                  color: Colors.transparent,
                  child: InkWell(
                    onTap: () => setState(() => sel ? selected.remove(key) : selected.add(key)),
                    borderRadius: BorderRadius.circular(20),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                      decoration: BoxDecoration(border: Border.all(color: sel ? AppColors.accent : AppColors.divider), borderRadius: BorderRadius.circular(20)),
                      child: Text(label, style: TextStyle(fontSize: 12, color: sel ? AppColors.accent : AppColors.text)),
                    ),
                  ),
                );
              }).toList(),
            ),
            const SizedBox(height: 18),
            ScButton(label: 'Save', expand: true, onTap: () => Navigator.of(context).pop(selected.toList())),
          ],
        );
      }),
    );
  }

  /// Engineers have more than edit (deactivate, delete), so tapping one asks.
  Future<void> _engineerActions(FirmData d, Map<String, dynamic> e) async {
    final active = e['status'] != 'inactive';
    final action = await showScSheet<String>(
      context,
      title: '${e['name'] ?? 'Engineer'}',
      subtitle: 'Engineer · ${e['phone'] ?? ''}',
      child: Column(
        children: [
          MenuRow(icon: PhosphorIconsRegular.userGear, label: 'Edit details', sub: 'Name, phone, area, password, permissions', onTap: () => Navigator.of(context).pop('edit')),
          const SizedBox(height: 8),
          MenuRow(
            icon: active ? PhosphorIconsRegular.prohibit : PhosphorIconsRegular.checkCircle,
            label: active ? 'Deactivate' : 'Activate',
            sub: active ? 'They can no longer sign in or take jobs' : 'Let them sign in and take jobs again',
            onTap: () => Navigator.of(context).pop('toggle'),
          ),
          const SizedBox(height: 8),
          MenuRow(icon: PhosphorIconsRegular.trash, label: 'Delete', sub: 'Blocked while they have open on-site work', onTap: () => Navigator.of(context).pop('delete')),
        ],
      ),
    );
    if (!mounted || action == null) return;
    final id = e['id'] ?? e['_id'];
    switch (action) {
      case 'edit':
        await _editEngineer(d, e);
      case 'toggle':
        await d.send('PATCH', '/api/firm-admin/engineers/$id/status', body: {'status': active ? 'inactive' : 'active'}, success: 'Engineer ${active ? 'deactivated' : 'activated'}.', reloadKeys: ['engineers']);
      case 'delete':
        final ok = await showDialog<bool>(
          context: context,
          builder: (context) => AlertDialog(
            backgroundColor: AppColors.surface,
            title: Text('Delete ${e['name']}?'),
            content: const Text("This removes the account. Past tickets keep the engineer's name."),
            actions: [
              TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('Cancel')),
              TextButton(onPressed: () => Navigator.of(context).pop(true), child: const Text('Delete', style: TextStyle(color: AppColors.dangerText))),
            ],
          ),
        );
        if (ok == true) await d.send('DELETE', '/api/firm-admin/engineers/$id', success: 'Engineer deleted.', reloadKeys: ['engineers']);
    }
  }

  Future<void> _editEngineer(FirmData d, Map<String, dynamic> e) async {
    final perms = (e['permissions'] as List?)?.map((p) => '$p').toList() ?? const <String>[];
    final currentStatus = '${e['status'] ?? 'active'}';
    final teams = _teamChoices(d, e);
    final body = await showDynamicFormSheet(context, title: 'Edit engineer', submitLabel: 'Save', initial: {
      'name': '${e['name'] ?? ''}',
      'phone': '${e['phone'] ?? ''}',
      'email': '${e['email'] ?? ''}',
      'address': '${e['address'] ?? ''}',
      'area': '${e['area'] ?? ''}',
      'pincode': '${e['pincode'] ?? ''}',
      'canCreateOnSite': perms.contains(_onSiteCreate) ? 'Yes' : 'No',
      'status': currentStatus,
      if (teams != null) 'team': teams.firstWhere((t) => t.id == '${e['branchId'] ?? ''}', orElse: () => teams.first).label,
    }, fields: _engineerFields(creating: false, teams: teams, onSite: d.session.moduleOn('on-site')));
    if (body == null) return;
    final id = e['id'] ?? e['_id'];
    final ok = await d.send('PATCH', '/api/firm-admin/engineers/$id', body: _engineerBody(body, teams, onSite: d.session.moduleOn('on-site')), success: null, refresh: false);
    if (!ok) return;
    // Status has its own endpoint; only call it when it actually changed.
    if ((body['status'] ?? currentStatus) != currentStatus) {
      await d.send('PATCH', '/api/firm-admin/engineers/$id/status', body: {'status': body['status']}, success: null, refresh: false);
    }
    d.session.showToast('Engineer updated.');
    await d.reload(['engineers']);
  }

  // ---- engineer form -------------------------------------------------------

  /// The teams the firm admin can put an engineer on (own team first), or null when the firm has no
  /// service centers or the person isn't the firm admin. A center that has since been switched off
  /// stays listed for an engineer who is still on it.
  List<({String id, String label})>? _teamChoices(FirmData d, Map<String, dynamic>? engineer) {
    if (d.branchMode || d.session.user?.role != 'firmAdmin') return null;
    final centers = centerOptionsFromResponse({'branches': d.branches});
    final currentId = '${engineer?['branchId'] ?? ''}';
    final choices = <({String id, String label})>[
      (id: '', label: _ownTeam),
      for (final c in centers) (id: c.id, label: c.name),
      if (currentId.isNotEmpty && !centers.any((c) => c.id == currentId)) (id: currentId, label: '${engineer?['branchName'] ?? 'Current center'} (inactive)'),
    ];
    return choices.length == 1 ? null : choices;
  }

  List<FieldSpec> _engineerFields({required bool creating, List<({String id, String label})>? teams, required bool onSite}) => [
        const FieldSpec('name', 'Name', required: true),
        const FieldSpec('phone', 'Phone', required: true),
        const FieldSpec('email', 'Email (optional)'),
        FieldSpec('password', creating ? 'Password' : 'New password (optional)', required: creating, obscure: true),
        const FieldSpec('address', 'Address'),
        const FieldSpec('area', 'Area'),
        const FieldSpec('pincode', 'Pincode'),
        if (onSite) const FieldSpec('canCreateOnSite', 'Can create on-site tickets', options: ['No', 'Yes']),
        if (teams != null) FieldSpec('team', 'Team', options: [for (final t in teams) t.label]),
        if (!creating) const FieldSpec('status', 'Status', options: ['active', 'inactive']),
      ];

  /// Maps the form back to the API shape (`permissions` is a list; blanks the
  /// server would treat as "clear this" are left out unless the user typed them).
  Map<String, dynamic> _engineerBody(Map<String, String> f, List<({String id, String label})>? teams, {required bool onSite}) {
    final team = teams?.where((t) => t.label == f['team']).firstOrNull;
    return {
      if (team != null) 'branchId': team.id.isEmpty ? null : team.id,
      'name': f['name'],
      'phone': f['phone'],
      'email': f['email'] ?? '',
      'address': f['address'] ?? '',
      'area': f['area'] ?? '',
      'pincode': f['pincode'] ?? '',
      // With on-site off the flag is not shown, so leave what is stored alone.
      if (onSite) 'permissions': f['canCreateOnSite'] == 'Yes' ? [_onSiteCreate] : <String>[],
      if ((f['password'] ?? '').isNotEmpty) 'password': f['password'],
    };
  }
}
