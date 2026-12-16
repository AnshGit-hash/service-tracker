import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/onsite_parts.dart';
import '../../core/onsite_ticket.dart';
import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../firm/firm_alerts.dart';
import '../firm/firm_data.dart';
import '../shared/alerts_screen.dart';
import '../shared/onsite_detail_screen.dart';
import '../shared/onsite_ticket_form_screen.dart';
import 'branch_stock_screen.dart';
import 'branch_transfers_screen.dart';
import '../shared/access_notice.dart';

/// A service center manager's landing tab: what is open, what is waiting on them, and a nudge
/// when stock is running low or a parcel from the firm is on its way.
class BranchHomeTab extends StatefulWidget {
  const BranchHomeTab({super.key, this.onSeeTickets});
  final VoidCallback? onSeeTickets;

  @override
  State<BranchHomeTab> createState() => _BranchHomeTabState();
}

class _BranchHomeTabState extends State<BranchHomeTab> {
  static const _attentionRows = 6;

  int? _incoming;
  int? _lowStock;

  @override
  void initState() {
    super.initState();
    _loadHints();
  }

  /// Two small counts for the banners; the tab works without them, so a failure just hides the banners.
  Future<void> _loadHints() async {
    final api = context.read<AppSession>().api;
    try {
      final res = await api.request('GET', '/api/on-site/transfers?status=in_transit&direction=to_branch');
      final transfers = res.data is Map ? res.data['transfers'] : null;
      if (mounted) setState(() => _incoming = transfers is List ? transfers.length : null);
    } catch (_) {
      if (mounted) setState(() => _incoming = null);
    }
    try {
      final res = await api.request('GET', '/api/on-site/branch-stock/parts');
      final parts = res.data is Map ? res.data['parts'] : null;
      if (mounted) setState(() => _lowStock = parts is List ? parts.whereType<Map>().where((p) => p['lowStock'] == true).length : null);
    } catch (_) {
      if (mounted) setState(() => _lowStock = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final d = context.watch<FirmData>();
    final user = d.session.user;
    final jobs = d.onSiteRequests;
    bool isOpen(Map<String, dynamic> j) => !['closed', 'cancelled'].contains('${j['status']}');
    final open = jobs.where(isOpen).length;
    final unassigned = jobs.where((j) => '${j['status']}' == 'open').length;
    final waitingPart = jobs.where((j) => '${j['status']}' == 'awaiting_part' || needsPricing(j)).length;
    final doa = jobs.where((j) => '${j['status']}' == 'doa').length;

    // Anything that is waiting on the office: unassigned, a part to quote or send, a DOA to decide.
    final attention = jobs.where((j) {
      final s = '${j['status']}';
      return s == 'open' || s == 'doa' || s == 'awaiting_part' || needsPricing(j);
    }).toList();

    return Scaffold(
      appBar: AppHeader(
        title: user?.branchName ?? 'Service center',
        subtitle: [user?.name ?? '', if ((user?.firmName ?? '').isNotEmpty) user!.firmName!].where((e) => e.isNotEmpty).join(' · '),
        showBack: false,
        actions: [Builder(builder: (context) => AlertsBell(onOpen: (ctx, alert) => openFirmAlert(ctx, d, alert)))],
      ),
      floatingActionButton: WriteFab(
        onPressed: () => _newTicket(d),
        child: const Icon(PhosphorIconsRegular.plus),
      ),
      body: RefreshIndicator(
        onRefresh: () async {
          await d.reload(['onSite', 'engineers']);
          await _loadHints();
        },
        child: ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.fromLTRB(18, 4, 18, 90),
          children: [
            if ((_incoming ?? 0) > 0) ...[
              _Nudge(
                icon: PhosphorIconsRegular.truck,
                text: '$_incoming ${_incoming == 1 ? 'parcel is' : 'parcels are'} on the way from the firm. Confirm when it arrives.',
                onTap: () => _open(const BranchTransfersScreen()),
              ),
              const SizedBox(height: 10),
            ],
            if ((_lowStock ?? 0) > 0) ...[
              _Nudge(
                icon: PhosphorIconsRegular.warning,
                text: '$_lowStock ${_lowStock == 1 ? 'part is' : 'parts are'} running low.',
                onTap: () => _open(const BranchStockScreen()),
              ),
              const SizedBox(height: 10),
            ],
            Column(
              spacing: 9,
              children: [
                IntrinsicHeight(
                  child: Row(spacing: 9, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    Expanded(child: KpiTile(label: 'Open tickets', value: '$open', sub: '${jobs.length} in total')),
                    Expanded(child: KpiTile(label: 'Not assigned', value: '$unassigned', sub: 'pick an engineer')),
                  ]),
                ),
                IntrinsicHeight(
                  child: Row(spacing: 9, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    Expanded(child: KpiTile(label: 'Waiting on a part', value: '$waitingPart', sub: 'quote or send')),
                    Expanded(child: KpiTile(label: 'DOA requests', value: '$doa', sub: 'approve or reject')),
                  ]),
                ),
              ],
            ),
            const SizedBox(height: 14),
            Row(
              spacing: 8,
              children: [
                QuickAction(icon: PhosphorIconsRegular.plus, label: 'New ticket', onTap: () => _newTicket(d)),
                QuickAction(icon: PhosphorIconsRegular.package, label: 'Stock', onTap: () => _open(const BranchStockScreen())),
                QuickAction(icon: PhosphorIconsRegular.truck, label: 'Transfers', onTap: () => _open(const BranchTransfersScreen())),
              ],
            ),
            const SizedBox(height: 22),
            SectionLabel(attention.length > _attentionRows ? 'Needs your attention · ${attention.length}' : 'Needs your attention'),
            if (d.errors.containsKey('onSite') && jobs.isEmpty)
              Text(d.errors['onSite']!, style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.55)))
            else if (attention.isEmpty)
              const EmptyState(icon: PhosphorIconsRegular.checkCircle, text: 'Nothing needs attention right now.')
            else ...[
              for (final j in attention.take(_attentionRows)) ...[
                _row(context, d, j),
                const SizedBox(height: 8),
              ],
              if (attention.length > _attentionRows && widget.onSeeTickets != null) ...[
                const SizedBox(height: 4),
                ScButton(label: 'View all ${jobs.length} tickets', kind: ScButtonKind.secondary, expand: true, onTap: widget.onSeeTickets),
              ],
            ],
          ],
        ),
      ),
    );
  }

  Widget _row(BuildContext context, FirmData d, Map<String, dynamic> j) {
    final status = '${j['status'] ?? 'open'}';
    final customer = (j['customerDetails'] as Map?) ?? const {};
    final hint = status == 'open'
        ? 'pick an engineer'
        : status == 'doa'
            ? 'DOA decision'
            : needsPricing(j)
                ? 'part to quote'
                : 'waiting for a part';
    return ScListRow(
      title: '${j['ticketId'] ?? 'On-site job'}',
      monoTitle: true,
      sub: '${customer['name'] ?? '—'} · ${customer['phone'] ?? ''}',
      tag: ScTag.status(status),
      icon: PhosphorIconsRegular.wrench,
      flag: isUrgentTicket(j) ? 'Urgent' : null,
      meta: hint,
      onTap: () async {
        final changed = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => OnsiteDetailScreen(job: j, engineers: d.engineers)));
        if (changed == true) d.reload(['onSite', 'engineers']);
      },
    );
  }

  Future<void> _newTicket(FirmData d) async {
    final created = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => OnsiteTicketFormScreen(engineers: d.engineers)));
    if (created == true) d.reload(['onSite', 'engineers']);
  }

  Future<void> _open(Widget screen) async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
    if (mounted) _loadHints();
  }
}

class _Nudge extends StatelessWidget {
  const _Nudge({required this.icon, required this.text, required this.onTap});
  final IconData icon;
  final String text;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onTap,
      child: InfoBanner(icon: icon, text: text),
    );
  }
}
