import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../../../widgets/dynamic_form_sheet.dart';
import '../master_admin_data.dart';
import '../subscription_sheets.dart';
import '../../../core/store_policy.dart';

/// Shared card list for Firms and Service Centers — same underlying
/// resource (`firms` collection, `type: 'distributor'` vs
/// `'service-center'`), same actions.
class OrganizationsTab extends StatefulWidget {
  const OrganizationsTab({super.key, required this.isServiceCenter});
  final bool isServiceCenter;
  @override
  State<OrganizationsTab> createState() => _OrganizationsTabState();
}

class _OrganizationsTabState extends State<OrganizationsTab> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true;

  final _query = TextEditingController();

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final d = context.watch<MasterAdminData>();
    final sc = widget.isServiceCenter;
    final all = sc ? d.serviceCenters : d.firms;
    final q = _query.text.trim().toLowerCase();
    final list = q.isEmpty
        ? all
        : all.where((f) => ['name', 'adminName', 'city', 'address', 'email', 'phone'].any((k) => '${f[k] ?? ''}'.toLowerCase().contains(q))).toList();

    return Scaffold(
      appBar: AppHeader(title: sc ? 'Service centres' : 'Firms', subtitle: sc ? '${all.length} partners' : '${all.length} subscribers', showBack: false),
      floatingActionButton: FloatingActionButton(onPressed: () => _create(d), child: const Icon(PhosphorIconsRegular.plus)),
      body: RefreshIndicator(
        onRefresh: d.fetchAll,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.fromLTRB(14, 2, 14, 90),
          children: [
            if (all.isNotEmpty) ...[
              ScSearchBar(controller: _query, hint: sc ? 'Centre or city' : 'Firm or city', onChanged: (_) => setState(() {})),
              const SizedBox(height: 12),
            ],
            if (list.isEmpty)
              EmptyState(
                icon: sc ? PhosphorIconsRegular.handshake : PhosphorIconsRegular.buildings,
                text: all.isEmpty ? (sc ? 'No service centres yet.' : 'No firms yet.') : 'Nothing matches “${_query.text.trim()}”',
              )
            else
              for (final f in list) ...[_card(context, d, f), const SizedBox(height: 9)],
          ],
        ),
      ),
    );
  }

  Widget _card(BuildContext context, MasterAdminData d, Map<String, dynamic> f) {
    final accessState = f['access'] is Map ? '${(f['access'] as Map)['state']}' : null;
    // Android only: the template and access state are the Founder's view of a firm, never shown on iOS.
    final status = '${(hideBusinessSubscriptionUi ? null : (accessState != null && accessState != 'active' ? accessStateLabel(accessState) : f['subscriptionStatus'])) ?? f['status'] ?? 'active'}';
    final where = '${f['city'] ?? f['address'] ?? ''}'.trim();
    final who = '${f['adminName'] ?? ''}'.trim();
    final actions = <Widget>[
      if (!hideBusinessSubscriptionUi) ...[
        ScButton(label: 'Subscription', dense: true, expand: true, onTap: () => showSubscriptionSheet(context, d, f)),
        ScButton(label: 'History', kind: ScButtonKind.secondary, dense: true, expand: true, onTap: () => showTransactionHistorySheet(context, d, f)),
      ],
      if (!widget.isServiceCenter) ScButton(label: 'Edit', kind: ScButtonKind.secondary, dense: true, expand: true, onTap: () => _edit(d, f)),
      if (!hideBusinessSubscriptionUi) ScButton(label: 'Remind', kind: ScButtonKind.secondary, dense: true, expand: true, onTap: () => _remind(d, f)),
    ];
    return Container(
      padding: const EdgeInsets.all(13),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Expanded(child: Text('${f['name'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500, letterSpacing: -0.1))),
            const SizedBox(width: 8),
            ScTag.status(status, small: true),
          ]),
          if (who.isNotEmpty || where.isNotEmpty) ...[
            const SizedBox(height: 4),
            Text([who, where].where((e) => e.isNotEmpty).join(' · '), maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.55))),
          ],
          const SizedBox(height: 9),
          Row(children: [
            Icon(PhosphorIconsRegular.usersThree, size: 13, color: AppColors.textMuted(0.45)),
            const SizedBox(width: 6),
            Expanded(child: Text('${f['employeeCount'] ?? 0} employees · ${f['monthlyRequestCount'] ?? 0} requests', style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.45)))),
          ]),
          if (!hideBusinessSubscriptionUi && f['plan'] is Map) ...[
            const SizedBox(height: 5),
            Row(children: [
              Icon(PhosphorIconsRegular.stack, size: 13, color: AppColors.textMuted(0.45)),
              const SizedBox(width: 6),
              Expanded(child: Text([firmTemplateLabel(f), if (firmModulesLabel(f) != null) firmModulesLabel(f)!, accessStateLabel(accessState)].join(' · '), style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.45)))),
            ]),
          ],
          const SizedBox(height: 12),
          for (var i = 0; i < actions.length; i += 2) ...[
            if (i > 0) const SizedBox(height: 8),
            Row(children: [
              Expanded(child: actions[i]),
              const SizedBox(width: 8),
              Expanded(child: i + 1 < actions.length ? actions[i + 1] : const SizedBox()),
            ]),
          ],
        ],
      ),
    );
  }

  Future<void> _create(MasterAdminData d) async {
    final role = widget.isServiceCenter ? 'service-center' : 'firmAdmin';
    final body = await showDynamicFormSheet(context, title: widget.isServiceCenter ? 'Add service centre' : 'Add firm', submitLabel: 'Create', fields: [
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
    await d.send('POST', '/api/auth/register', body: {...body, 'role': role}, success: 'Account created.');
  }

  Future<void> _edit(MasterAdminData d, Map<String, dynamic> f) async {
    final body = await showDynamicFormSheet(context, title: 'Edit firm', submitLabel: 'Save', initial: f.map((k, v) => MapEntry(k, '$v')), fields: const [
      FieldSpec('name', 'Name', required: true),
      FieldSpec('email', 'Email', required: true),
      FieldSpec('phone', 'Phone'),
      FieldSpec('address', 'Address'),
      FieldSpec('website', 'Website'),
    ]);
    if (body != null) await d.send('PUT', '/api/master-admin/firms/${recordId(f)}', body: body, success: 'Firm updated.');
  }

  Future<void> _remind(MasterAdminData d, Map<String, dynamic> f) async {
    await d.send('POST', '/api/master-admin/notifications', body: {
      'firmId': recordId(f),
      'message': 'This is a reminder that your SmartCare subscription payment is due. Please renew to avoid service interruption.',
      'type': 'payment_reminder',
    }, success: 'Reminder sent.', refresh: false);
  }
}
