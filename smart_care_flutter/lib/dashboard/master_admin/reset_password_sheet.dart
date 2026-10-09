import 'package:flutter/material.dart';

import '../../core/helpers.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/sheet_scaffold.dart';
import 'master_admin_data.dart';

/// Search any user by name/email/phone/role and set a new password —
/// `GET /api/master-admin/users?q=` + `PUT /api/master-admin/users/{id}/password`.
/// A second, separate password-reset path from the per-kind ones on the
/// Firm Admins/Customers tabs (see CURRENT_ARCHITECTURE.md §6) — both are
/// real, working endpoints, just not unified server-side.
Future<void> showResetAnyUserPasswordSheet(BuildContext context, MasterAdminData d) {
  return showScSheet(
    context,
    title: 'Reset any user password',
    child: _ResetPasswordForm(d: d),
  );
}

class _ResetPasswordForm extends StatefulWidget {
  const _ResetPasswordForm({required this.d});
  final MasterAdminData d;
  @override
  State<_ResetPasswordForm> createState() => _ResetPasswordFormState();
}

class _ResetPasswordFormState extends State<_ResetPasswordForm> {
  final _query = TextEditingController();
  bool _searching = false;
  List<Map<String, dynamic>> _results = [];
  Map<String, dynamic>? _selected;
  final _password = TextEditingController();

  Future<void> _search() async {
    setState(() => _searching = true);
    try {
      final res = await widget.d.session.api.request('GET', '/api/master-admin/users', query: {'q': _query.text.trim()});
      setState(() => _results = normalizeItems(res.data));
    } catch (e) {
      widget.d.session.showToast(friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _searching = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_selected != null) {
      final u = _selected!;
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('${u['name']} · ${labelize('${u['role']}')}', style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500)),
          const SizedBox(height: 3),
          Text('${u['email'] ?? u['phone'] ?? ''}', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.55))),
          const SizedBox(height: 14),
          ScField(label: 'New password', controller: _password, obscure: true, hint: 'At least 6 characters'),
          const SizedBox(height: 16),
          ScButton(
            label: 'Set password',
            expand: true,
            onTap: () async {
              if (_password.text.length < 6) {
                widget.d.session.showToast('Password must be at least 6 characters.', error: true);
                return;
              }
              Navigator.of(context).pop();
              await widget.d.send('PUT', '/api/master-admin/users/${recordId(u)}/password', body: {'password': _password.text}, success: 'Password updated.', refresh: false);
            },
          ),
        ],
      );
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(children: [
          Expanded(child: ScSearchBar(controller: _query, hint: 'Name, email, phone', onChanged: (_) {})),
          const SizedBox(width: 9),
          ScButton(label: 'Search', dense: true, onTap: _searching ? null : _search),
        ]),
        const SizedBox(height: 14),
        if (_searching) const Center(child: CircularProgressIndicator())
        else if (_results.isEmpty)
          const EmptyState(icon: PhosphorIconsRegular.magnifyingGlass, text: 'Search for a user by name, email, or phone.')
        else
          ..._results.map((u) => Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: MenuRow(icon: PhosphorIconsRegular.user, label: '${u['name']}', sub: '${labelize('${u['role']}')} · ${u['email'] ?? u['phone'] ?? ''}', onTap: () => setState(() => _selected = u)),
              )),
      ],
    );
  }
}
