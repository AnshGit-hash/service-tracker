import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../sheets/status_update_sheet.dart' show kServiceStatuses;
import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../firm_data.dart';
import '../request_detail_screen.dart';
import '../request_wizard_screen.dart';
import 'challans_tab.dart';
import 'onsite_tab.dart';
import 'stock_tab.dart';

/// The dashboard landing tab — mirrors the original design's `FirmDash` /
/// `EmployeeHome` (KPI grid, status pipeline, quick actions, workload),
/// wired to real `FirmData` instead of mock state. Since real quota/limit
/// numbers depend on the firm's subscription plan (not duplicated
/// client-side), the quota KPI shows the persisted `monthlyRequestCount`
/// and plan tier rather than a fabricated "of X allowed".
class DashboardTab extends StatelessWidget {
  const DashboardTab({super.key, required this.employeeMode});
  final bool employeeMode;

  @override
  Widget build(BuildContext context) {
    final d = context.watch<FirmData>();
    final requests = d.serviceRequests;
    final onSite = d.onSiteRequests;
    final today = DateTime.now();
    final loggedToday = requests.where((r) {
      final dt = DateTime.tryParse('${r['createdAt'] ?? ''}');
      return dt != null && dt.year == today.year && dt.month == today.month && dt.day == today.day;
    }).length;
    final closed = requests.where((r) => r['status'] == 'closed').length;
    final underRepair = requests.where((r) => r['status'] == 'in_house_repair').length;
    final readyToHandOver = requests.where((r) => r['status'] == 'back_from_service').toList();
    final openOnSite = onSite.where((j) => !['closed', 'cancelled'].contains('${j['status']}')).length;
    final collectibleDue = requests.fold<num>(0, (sum, r) => sum + ((r['collectible'] as Map?)?['balanceDue'] as num? ?? 0));
    final needsAttention = [
      ...readyToHandOver,
      ...requests.where((r) => r['status'] == 'in_for_service'),
    ].take(8).toList();

    return Scaffold(
      appBar: AppHeader(
        title: employeeMode ? 'Today' : (d.session.user?.firmName ?? 'SmartCare'),
        subtitle: employeeMode ? (d.session.user?.name ?? '') : 'Firm admin · ${d.firm?['subscriptionTier'] ?? 'active'}',
        showBack: false,
        actions: employeeMode
            ? null
            : [
                Builder(builder: (context) {
                  final unread = d.notifications.where((n) => n['isRead'] != true).length;
                  return ScIconButton(icon: PhosphorIconsRegular.bell, badge: unread > 0 ? '$unread' : null, onTap: () => _showNotifications(context, d));
                }),
              ],
      ),
      floatingActionButton: FloatingActionButton(
        backgroundColor: AppColors.accent,
        foregroundColor: Colors.white,
        onPressed: () => _push(context, d, const RequestWizardScreen()),
        child: const Icon(PhosphorIconsRegular.plus),
      ),
      body: RefreshIndicator(
        onRefresh: d.fetchAll,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(18, 4, 18, 90),
          children: [
            GridView.count(
              crossAxisCount: 2,
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              mainAxisSpacing: 9,
              crossAxisSpacing: 9,
              childAspectRatio: 1.55,
              children: employeeMode
                  ? [
                      KpiTile(label: 'Logged today', value: '$loggedToday', sub: '${requests.length} total'),
                      KpiTile(label: 'Under repair', value: '$underRepair', sub: 'bench + centre'),
                      KpiTile(label: 'Ready to hand over', value: '${readyToHandOver.length}', sub: 'call customer'),
                      KpiTile(label: 'Open on-site', value: '$openOnSite', sub: '${onSite.length} total'),
                    ]
                  : [
                      KpiTile(label: 'RMAs this month', value: '${d.firm?['monthlyRequestCount'] ?? requests.length}', sub: '${d.firm?['subscriptionTier'] ?? ''} plan'),
                      KpiTile(label: 'Open RMAs', value: '${requests.length - closed}', sub: '$closed closed'),
                      KpiTile(label: 'Open on-site', value: '$openOnSite', sub: '${onSite.length} total'),
                      KpiTile(label: 'Collectible due', value: '₹${collectibleDue.toStringAsFixed(0)}', sub: 'across all RMAs'),
                    ],
            ),
            const SizedBox(height: 20),
            const SectionLabel('Pipeline'),
            ..._pipeline(requests),
            const SizedBox(height: 18),
            Row(
              children: [
                QuickAction(icon: PhosphorIconsRegular.plus, label: 'New RMA', onTap: () => _push(context, d, const RequestWizardScreen())),
                QuickAction(icon: PhosphorIconsRegular.houseLine, label: 'On-site', onTap: () => _push(context, d, const OnsiteTab())),
                QuickAction(icon: PhosphorIconsRegular.package, label: 'Stock', onTap: () => _push(context, d, const StockTab())),
                QuickAction(icon: PhosphorIconsRegular.truck, label: 'Challans', onTap: () => _push(context, d, const ChallansTab())),
              ],
            ),
            const SizedBox(height: 22),
            if (!employeeMode) ...[
              const SectionLabel('Engineer workload'),
              if (d.engineers.isEmpty)
                Text('No engineers added yet.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.5)))
              else
                ..._workload(d),
            ] else ...[
              const SectionLabel('Needs your attention'),
              if (needsAttention.isEmpty)
                const EmptyState(icon: PhosphorIconsRegular.checkCircle, text: 'Nothing needs attention right now.')
              else
                ...needsAttention.map((r) => Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: _requestRow(context, d, r),
                    )),
            ],
          ],
        ),
      ),
    );
  }

  List<Widget> _pipeline(List<Map<String, dynamic>> requests) {
    final counts = {for (final s in kServiceStatuses) s: requests.where((r) => r['status'] == s).length};
    final maxCount = counts.values.fold<int>(1, (a, b) => a > b ? a : b);
    return kServiceStatuses.map((s) {
      final c = counts[s] ?? 0;
      return Padding(
        padding: const EdgeInsets.only(bottom: 9),
        child: Row(
          children: [
            SizedBox(
              width: 96,
              child: Text(labelize(s), maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 10.5, color: AppColors.textMuted(0.6))),
            ),
            const SizedBox(width: 6),
            Expanded(
              child: ClipRRect(
                borderRadius: BorderRadius.circular(4),
                child: LinearProgressIndicator(
                  value: c / maxCount,
                  minHeight: 10,
                  backgroundColor: AppColors.neutral900,
                  color: s == 'rejected_for_service' ? AppColors.dangerLine : AppColors.accent,
                ),
              ),
            ),
            const SizedBox(width: 10),
            SizedBox(width: 20, child: Text('$c', textAlign: TextAlign.right, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500))),
          ],
        ),
      );
    }).toList();
  }

  List<Widget> _workload(FirmData d) {
    return d.engineers.map((e) {
      final id = recordId(e);
      final open = d.onSiteRequests.where((j) => '${j['assignedEngineerId'] ?? ''}' == id && !['closed', 'cancelled'].contains('${j['status']}')).length;
      return Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(children: [
              Expanded(child: Text('${e['name'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w500))),
              Text('$open open', style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.5))),
            ]),
            const SizedBox(height: 6),
            ClipRRect(
              borderRadius: BorderRadius.circular(3),
              child: LinearProgressIndicator(value: (open / 8).clamp(0, 1).toDouble(), minHeight: 5, backgroundColor: AppColors.neutral900, color: AppColors.accent),
            ),
          ],
        ),
      );
    }).toList();
  }

  Widget _requestRow(BuildContext context, FirmData d, Map<String, dynamic> r) {
    final requester = r['requesterInfo'] as Map? ?? {};
    final products = (r['servicedProducts'] as List? ?? []).cast<Map>();
    final firstProduct = products.isNotEmpty ? '${products.first['productName'] ?? ''}' : '';
    return ScListRow(
      title: '${r['rmaCode'] ?? ''}',
      sub: '${requester['name'] ?? ''} · $firstProduct',
      tag: ScTag.status('${r['status'] ?? ''}'),
      icon: PhosphorIconsRegular.clock,
      meta: formatDate(r['createdAt']),
      onTap: () => _push(context, d, RequestDetailScreen(id: recordId(r))),
    );
  }

  void _push(BuildContext context, FirmData d, Widget screen) {
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChangeNotifierProvider.value(value: d, child: screen)));
  }

  void _showNotifications(BuildContext context, FirmData d) {
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: AppColors.surface,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(AppRadius.lg))),
      builder: (context) => SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(18, 16, 18, 18),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text('Notifications', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w500)),
              const SizedBox(height: 12),
              if (d.notifications.isEmpty) const EmptyState(icon: PhosphorIconsRegular.bell, text: 'No notifications.'),
              ConstrainedBox(
                constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.5),
                child: ListView.separated(
                  shrinkWrap: true,
                  itemCount: d.notifications.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 8),
                  itemBuilder: (context, i) {
                    final n = d.notifications[i];
                    final read = n['isRead'] == true;
                    return Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(color: AppColors.bg, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
                      child: Row(
                        children: [
                          Expanded(child: Text('${n['message'] ?? ''}', style: TextStyle(fontSize: 12.5, color: read ? AppColors.textMuted(0.6) : AppColors.text))),
                          if (!read)
                            TextButton(
                              onPressed: () async {
                                await d.send('PATCH', '/api/firm-admin/notifications', body: {'notificationId': n['_id'] ?? n['id']}, refresh: false);
                                await d.fetchAll();
                                if (context.mounted) Navigator.of(context).pop();
                              },
                              child: const Text('Mark read', style: TextStyle(fontSize: 11, color: AppColors.accent)),
                            ),
                        ],
                      ),
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
