import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../../../widgets/dynamic_form_sheet.dart';
import '../master_admin_data.dart';
import '../subscription_sheets.dart';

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

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final d = context.watch<MasterAdminData>();
    final list = widget.isServiceCenter ? d.serviceCenters : d.firms;
    if (list.isEmpty) {
      return EmptyState(icon: widget.isServiceCenter ? PhosphorIconsRegular.handshake : PhosphorIconsRegular.buildings, text: widget.isServiceCenter ? 'No service centres yet.' : 'No firms yet.');
    }
    return ListView.separated(
      padding: const EdgeInsets.fromLTRB(14, 10, 14, 90),
      itemCount: list.length,
      separatorBuilder: (_, _) => const SizedBox(height: 9),
      itemBuilder: (context, i) => _card(context, d, list[i]),
    );
  }

  Widget _card(BuildContext context, MasterAdminData d, Map<String, dynamic> f) {
    final status = '${f['subscriptionStatus'] ?? f['status'] ?? 'active'}';
    return Container(
      padding: const EdgeInsets.all(13),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Expanded(child: Text('${f['name'] ?? ''}', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500))),
            ScTag.status(status, small: true),
          ]),
          const SizedBox(height: 4),
          Text('${f['adminName'] ?? ''} · ${f['city'] ?? f['address'] ?? ''}', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.55))),
          const SizedBox(height: 3),
          Text('${f['employeeCount'] ?? 0} employees · ${f['monthlyRequestCount'] ?? 0} requests', style: TextStyle(fontSize: 10.5, color: AppColors.textMuted(0.4))),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              ScButton(label: 'Subscription', dense: true, onTap: () => showSubscriptionSheet(context, d, f)),
              if (!widget.isServiceCenter) ScButton(label: 'Edit', kind: ScButtonKind.secondary, dense: true, onTap: () => _edit(d, f)),
              ScButton(label: 'History', kind: ScButtonKind.secondary, dense: true, onTap: () => showTransactionHistorySheet(context, d, f)),
              ScButton(label: 'Remind', kind: ScButtonKind.secondary, dense: true, onTap: () => _remind(d, f)),
            ],
          ),
        ],
      ),
    );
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
