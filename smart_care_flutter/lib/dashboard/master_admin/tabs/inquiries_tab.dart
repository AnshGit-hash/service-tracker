import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../approve_registration_sheet.dart';
import '../master_admin_data.dart';

class InquiriesTab extends StatefulWidget {
  const InquiriesTab({super.key});
  @override
  State<InquiriesTab> createState() => _InquiriesTabState();
}

class _InquiriesTabState extends State<InquiriesTab> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true;

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final d = context.watch<MasterAdminData>();
    if (d.inquiries.isEmpty) {
      return const EmptyState(icon: PhosphorIconsRegular.tray, text: 'No inquiries.');
    }
    return ListView.separated(
      padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
      itemCount: d.inquiries.length,
      separatorBuilder: (_, _) => const SizedBox(height: 9),
      itemBuilder: (context, i) => _card(context, d, d.inquiries[i]),
    );
  }

  Widget _card(BuildContext context, MasterAdminData d, Map<String, dynamic> inq) {
    final status = '${inq['status'] ?? 'pending'}';
    final resolved = status == 'resolved';
    final isRegistration = inq['type'] == 'registration_request';
    return Container(
      padding: const EdgeInsets.all(13),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Expanded(child: Text('${inq['adminName'] ?? inq['name'] ?? ''}', style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w500))),
            ScTag.status(status, small: true),
          ]),
          const SizedBox(height: 5),
          Text('${inq['adminPhone'] ?? inq['phone'] ?? ''}', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.55))),
          const SizedBox(height: 3),
          Text(formatDate(inq['createdAt']), style: TextStyle(fontSize: 10.5, color: AppColors.textMuted(0.4))),
          const SizedBox(height: 8),
          if (isRegistration)
            FactCard(rows: [
              FactRow(k: 'Firm', v: '${inq['firmName'] ?? '—'}'),
              FactRow(k: 'Plan requested', v: labelize('${inq['role'] ?? 'firmAdmin'}')),
            ])
          else
            Text('${inq['message'] ?? ''}', style: TextStyle(fontSize: 12.5, color: AppColors.textMuted(0.65))),
          if (!resolved) ...[
            const SizedBox(height: 10),
            Row(children: [
              if (isRegistration) ...[
                Expanded(child: ScButton(label: 'Approve', dense: true, onTap: () => showApproveRegistrationSheet(context, d, inq))),
                const SizedBox(width: 8),
              ],
              Expanded(child: ScButton(label: 'Contacted', kind: ScButtonKind.secondary, dense: true, onTap: () => d.send('PATCH', '/api/master-admin/inquiries', body: {'id': recordId(inq), 'status': 'contacted'}, success: 'Marked contacted.'))),
              const SizedBox(width: 8),
              Expanded(child: ScButton(label: 'Resolved', kind: ScButtonKind.secondary, dense: true, onTap: () => d.send('PATCH', '/api/master-admin/inquiries', body: {'id': recordId(inq), 'status': 'resolved'}, success: 'Marked resolved.'))),
            ]),
          ],
        ],
      ),
    );
  }
}
