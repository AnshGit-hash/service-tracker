import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../core/rma_row.dart';
import '../../../sheets/status_update_sheet.dart' show kServiceStatuses;
import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../../shared/alerts_screen.dart';
import '../firm_alerts.dart';
import '../firm_data.dart';
import '../request_detail_screen.dart';
import '../request_wizard_screen.dart';
import 'challans_tab.dart';
import 'onsite_tab.dart';
import 'stock_tab.dart';
import '../../../core/store_policy.dart';

/// The dashboard landing tab — mirrors the original design's `FirmDash` /
/// `EmployeeHome` (KPI grid, status pipeline, quick actions, workload),
/// wired to real `FirmData` instead of mock state. Since real quota/limit
/// numbers depend on the firm's subscription plan (not duplicated
/// client-side), the quota KPI shows the persisted `monthlyRequestCount`
/// and plan tier rather than a fabricated "of X allowed".
class DashboardTab extends StatelessWidget {
  const DashboardTab({super.key, required this.employeeMode, this.onSeeRequests});
  final bool employeeMode;

  /// Employee Today: jumps to the RMAs tab ("View all").
  final VoidCallback? onSeeRequests;

  static const _attentionRows = 5;

  @override
  Widget build(BuildContext context) {
    final d = context.watch<FirmData>();
    // Same module keys firm_shell.dart/more_screen.dart gate the bottom nav
    // and More menu on — the quick actions and FAB below reach the same
    // screens, so they need the same check.
    bool canSee(String key) => d.session.user?.hasModuleAccess(key) ?? true;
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
    ];

    return Scaffold(
      appBar: AppHeader(
        title: employeeMode ? 'Today' : (d.session.user?.firmName ?? 'SmartCare'),
        subtitle: employeeMode ? [d.session.user?.name ?? '', if ((d.session.user?.firmName ?? '').isNotEmpty) '${d.session.user!.firmName} front desk'].where((e) => e.isNotEmpty).join(' · ') : (hideBusinessSubscriptionUi || d.firm?['subscriptionTier'] == null ? 'Firm admin' : 'Firm admin · ${labelize('${d.firm?['subscriptionTier']}')} plan'),
        showBack: false,
        actions: [Builder(builder: (context) => AlertsBell(onOpen: (ctx, alert) => openFirmAlert(ctx, d, alert)))],
      ),
      floatingActionButton: canSee('service-requests')
          ? FloatingActionButton(
              onPressed: () => _push(context, d, const RequestWizardScreen()),
              child: const Icon(PhosphorIconsRegular.plus),
            )
          : null,
      body: RefreshIndicator(
        onRefresh: d.fetchAll,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(18, 4, 18, 90),
          children: [
            // The website shows this as a persistent top-of-page banner
            // (firm-admin-dashboard.tsx); mobile previously only toasted it
            // once at login, so it was easy to miss on a later session.
            if (!employeeMode && !hideBusinessSubscriptionUi && d.session.user?.isGracePeriod == true) ...[
              InfoBanner(
                icon: PhosphorIconsRegular.warning,
                color: AppColors.dangerText,
                text: 'Payment overdue: your subscription has expired. Your account will be locked on '
                    '${d.session.user?.gracePeriodEndDate != null ? formatDate(d.session.user!.gracePeriodEndDate) : 'soon'}. '
                    'Please renew immediately.',
              ),
              const SizedBox(height: 14),
            ],
            _kpiGrid(employeeMode
                ? [
                    KpiTile(label: 'Logged today', value: '$loggedToday', sub: '${requests.length} total'),
                    KpiTile(label: 'Under repair', value: '$underRepair', sub: 'bench + centre'),
                    KpiTile(label: 'Ready to hand over', value: '${readyToHandOver.length}', sub: 'call customer'),
                    KpiTile(label: 'Open on-site', value: '$openOnSite', sub: '${onSite.length} total'),
                  ]
                : [
                    KpiTile(label: 'RMAs this month', value: '${d.firm?['monthlyRequestCount'] ?? requests.length}', sub: hideBusinessSubscriptionUi || d.firm?['subscriptionTier'] == null ? 'this month' : '${labelize('${d.firm?['subscriptionTier']}')} plan'),
                    KpiTile(label: 'Open RMAs', value: '${requests.length - closed}', sub: '$closed closed'),
                    KpiTile(label: 'Open on-site', value: '$openOnSite', sub: '${onSite.length} total'),
                    KpiTile(label: 'Collectible due', value: formatRupees(collectibleDue), sub: 'across all RMAs'),
                  ]),
            // The pipeline is the firm admin's overview; the employee's Today is
            // KPIs, shortcuts and what needs doing.
            if (!employeeMode) ...[
              const SizedBox(height: 14),
              _pipeline(requests),
            ],
            const SizedBox(height: 14),
            Row(
              spacing: 8,
              children: [
                if (canSee('service-requests')) QuickAction(icon: PhosphorIconsRegular.plus, label: 'New RMA', onTap: () => _push(context, d, const RequestWizardScreen())),
                if (canSee('on-site')) QuickAction(icon: PhosphorIconsRegular.houseLine, label: 'On-site', onTap: () => _push(context, d, const OnsiteTab())),
                if (canSee('stock')) QuickAction(icon: PhosphorIconsRegular.package, label: 'Stock', onTap: () => _push(context, d, const StockTab())),
                if (canSee('transport-challans')) QuickAction(icon: PhosphorIconsRegular.truck, label: 'Challans', onTap: () => _push(context, d, const ChallansTab())),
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
              SectionLabel(needsAttention.length > _attentionRows ? 'Needs your attention · ${needsAttention.length}' : 'Needs your attention'),
              if (needsAttention.isEmpty)
                const EmptyState(icon: PhosphorIconsRegular.checkCircle, text: 'Nothing needs attention right now.')
              else ...[
                for (final r in needsAttention.take(_attentionRows)) ...[
                  _requestRow(context, d, r, hint: r['status'] == 'back_from_service' ? 'call for pickup' : 'needs a challan'),
                  const SizedBox(height: 8),
                ],
                if (needsAttention.length > _attentionRows && onSeeRequests != null) ...[
                  const SizedBox(height: 4),
                  ScButton(label: 'View all ${requests.length} RMAs', kind: ScButtonKind.secondary, expand: true, onTap: onSeeRequests),
                ],
              ],
            ],
          ],
        ),
      ),
    );
  }

  /// Two-column KPI rows whose height follows their content.
  Widget _kpiGrid(List<Widget> tiles) {
    return Column(
      spacing: 9,
      children: [
        for (var i = 0; i < tiles.length; i += 2)
          IntrinsicHeight(
            child: Row(
              spacing: 9,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [Expanded(child: tiles[i]), Expanded(child: i + 1 < tiles.length ? tiles[i + 1] : const SizedBox())],
            ),
          ),
      ],
    );
  }

  /// Bar colour by state: waiting stays grey, active work is red, the
  /// alarm state is the hot red and delivered work goes quiet.
  Color _barColor(String s) {
    switch (s) {
      case 'in_for_service':
      case 'gone_for_service':
        return AppColors.neutral500;
      case 'rejected_for_service':
        return AppColors.dangerLine;
      case 'closed':
        return AppColors.neutral700;
      default:
        return AppColors.accent;
    }
  }

  Widget _pipeline(List<Map<String, dynamic>> requests) {
    final counts = {for (final s in kServiceStatuses) s: requests.where((r) => r['status'] == s).length};
    // Scale against open work only: delivered RMAs pile up (hundreds) and would
    // otherwise flatten every live status to a sliver.
    final maxOpen = counts.entries.where((e) => e.key != 'closed').fold<int>(1, (a, e) => e.value > a ? e.value : a);
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(10), border: Border.all(color: AppColors.neutral800)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Text('PIPELINE', style: TextStyle(fontSize: 10, letterSpacing: 1, color: AppColors.textMuted(0.5))),
            const Spacer(),
            Text('by status', style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.45))),
          ]),
          const SizedBox(height: 13),
          ...kServiceStatuses.map((s) {
            final c = counts[s] ?? 0;
            return Padding(
              padding: const EdgeInsets.only(bottom: 9),
              child: Row(
                children: [
                  SizedBox(
                    width: 108,
                    child: Text(statusLabel(s, rma: true), maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.65))),
                  ),
                  Expanded(
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(5),
                      child: LinearProgressIndicator(
                        value: (c / maxOpen).clamp(0, 1).toDouble(),
                        minHeight: 8,
                        backgroundColor: AppColors.text.withValues(alpha: 0.08),
                        color: _barColor(s),
                      ),
                    ),
                  ),
                  SizedBox(width: 40, child: Text('$c', maxLines: 1, textAlign: TextAlign.right, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500))),
                ],
              ),
            );
          }),
        ],
      ),
    );
  }

  List<Widget> _workload(FirmData d) {
    return d.engineers.map((e) {
      final id = recordId(e);
      final open = d.onSiteRequests.where((j) => '${j['assignedEngineerId'] ?? ''}' == id && !['closed', 'cancelled'].contains('${j['status']}')).length;
      return Padding(
        padding: const EdgeInsets.only(bottom: 9),
        child: Container(
          padding: const EdgeInsets.fromLTRB(13, 12, 13, 12),
          decoration: BoxDecoration(borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(children: [
                Expanded(child: Text('${e['name'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w500))),
                Text(open == 0 ? 'idle' : '$open open', style: TextStyle(fontSize: 11, color: open == 0 ? AppColors.textMuted(0.45) : AppColors.accent)),
              ]),
              const SizedBox(height: 9),
              ClipRRect(
                borderRadius: BorderRadius.circular(2),
                child: LinearProgressIndicator(value: (open / 8).clamp(0, 1).toDouble(), minHeight: 3, backgroundColor: AppColors.text.withValues(alpha: 0.10), color: AppColors.accent600),
              ),
            ],
          ),
        ),
      );
    }).toList();
  }

  Widget _requestRow(BuildContext context, FirmData d, Map<String, dynamic> r, {String? hint}) {
    final requester = r['requesterInfo'] as Map? ?? {};
    final products = (r['servicedProducts'] as List? ?? []).cast<Map>();
    final firstProduct = products.isNotEmpty ? '${products.first['productName'] ?? ''}' : '';
    final lines = rmaRowLines(code: r['rmaCode'], customer: requester['name'], detail: hint ?? firstProduct);
    return ScListRow(
      title: lines.title,
      monoTitle: lines.titleIsCode,
      sub: lines.sub,
      tag: ScTag.status('${r['status'] ?? ''}', rma: true),
      icon: PhosphorIconsRegular.clock,
      meta: formatDate(r['createdAt']),
      onTap: () => _push(context, d, RequestDetailScreen(id: recordId(r))),
    );
  }

  void _push(BuildContext context, FirmData d, Widget screen) {
    Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChangeNotifierProvider.value(value: d, child: screen)));
  }

}
