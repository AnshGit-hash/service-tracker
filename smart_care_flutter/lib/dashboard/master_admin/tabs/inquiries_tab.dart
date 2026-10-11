import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../approve_registration_sheet.dart';
import '../../shared/alerts_screen.dart';
import '../master_admin_data.dart';
import '../../../core/store_policy.dart';

class InquiriesTab extends StatefulWidget {
  const InquiriesTab({super.key});
  @override
  State<InquiriesTab> createState() => _InquiriesTabState();
}

class _InquiriesTabState extends State<InquiriesTab> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true;

  static const _filters = ['All', 'Pending', 'Contacted', 'Resolved'];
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
    final d = context.watch<MasterAdminData>();
    final q = _query.text.trim().toLowerCase();
    final rows = d.inquiries.where((i) {
      if (_filter != 'All' && '${i['status'] ?? 'pending'}'.toLowerCase() != _filter.toLowerCase()) return false;
      if (q.isEmpty) return true;
      return ['adminName', 'name', 'firmName', 'adminPhone', 'phone', 'message', 'adminEmail', 'email'].any((k) => '${i[k] ?? ''}'.toLowerCase().contains(q));
    }).toList();
    final pending = d.inquiries.where((i) => i['status'] == 'pending').length;

    return Scaffold(
      appBar: AppHeader(
        title: 'Inquiries',
        subtitle: pending > 0 ? '$pending pending review' : 'Inbox clear · ${d.inquiries.length} total',
        showBack: false,
        actions: const [AlertsBell()],
      ),
      body: RefreshIndicator(
        onRefresh: d.fetchAll,
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.fromLTRB(14, 2, 14, 24),
          children: [
            ScSearchBar(controller: _query, hint: 'Firm, person, phone', onChanged: (_) => setState(() {})),
            const SizedBox(height: 10),
            FilterChips(options: _filters, value: _filter, onChanged: (v) => setState(() => _filter = v)),
            const SizedBox(height: 12),
            if (rows.isEmpty)
              EmptyState(icon: PhosphorIconsRegular.tray, text: d.inquiries.isEmpty ? 'No inquiries.' : 'No inquiries match')
            else
              for (final inq in rows) ...[_card(context, d, inq), const SizedBox(height: 9)],
          ],
        ),
      ),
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
              FactRow(k: hideBusinessSubscriptionUi ? 'Type' : 'Plan requested', v: labelize('${inq['role'] ?? 'firmAdmin'}')),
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
