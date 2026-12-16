import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../core/onsite_branch.dart';
import '../../../core/onsite_parts.dart';
import '../../../core/onsite_ticket.dart';
import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../../shared/error_retry.dart';
import '../../shared/onsite_detail_screen.dart';
import '../../shared/onsite_ticket_form_screen.dart';
import '../firm_data.dart';
import '../../shared/access_notice.dart';

const _kOnSiteFilters = ['all', 'open', 'assigned', 'engineer_en_route', 'work_in_progress', 'on_hold', 'awaiting_part', 'doa', 'closed', 'cancelled'];

class OnsiteTab extends StatefulWidget {
  const OnsiteTab({super.key});
  @override
  State<OnsiteTab> createState() => _OnsiteTabState();
}

class _OnsiteTabState extends State<OnsiteTab> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true;
  final _query = TextEditingController();
  String _status = 'all';

  /// 'list' is one flat list; 'grouped' is service center -> engineer (just engineer for a center's own manager).
  String _view = 'list';
  String _center = kAllCenters;
  final Set<String> _collapsed = {};

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final d = context.watch<FirmData>();
    var list = d.onSiteRequests.where((r) => (_status == 'all' || '${r['status']}' == _status) && matchesCenterFilter(r, _center)).toList();
    final q = _query.text.trim().toLowerCase();
    if (q.isNotEmpty) list = list.where((r) => prettyJson(r).toLowerCase().contains(q)).toList();
    final open = d.onSiteRequests.where((j) => !['closed', 'cancelled'].contains('${j['status']}')).length;
    final centers = centerOptionsOf(d.onSiteRequests);
    // The center filter is for the firm's office, and only once it has centers (or jobs sent to one).
    final showCenterFilter = !d.branchMode && (d.branches.isNotEmpty || centers.isNotEmpty);
    final canGroup = d.branchMode || showCenterFilter;

    return Scaffold(
      appBar: AppHeader(title: 'On-site service', subtitle: '${d.onSiteRequests.length} ${d.onSiteRequests.length == 1 ? 'ticket' : 'tickets'} · $open open'),
      floatingActionButton: WriteFab(
        onPressed: () => _createRequest(d),
        child: const Icon(PhosphorIconsRegular.plus),
      ),
      body: Padding(
        padding: const EdgeInsets.fromLTRB(14, 2, 14, 0),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ScSearchBar(controller: _query, hint: 'Ticket, customer, engineer', onChanged: (_) => setState(() {})),
            const SizedBox(height: 10),
            FilterChips(options: _kOnSiteFilters, value: _status, onChanged: (v) => setState(() => _status = v)),
            if (showCenterFilter) ...[
              const SizedBox(height: 8),
              FilterChips(
                options: [kAllCenters, kFirmOnly, ...centers.map((c) => c.value)],
                value: _center,
                onChanged: (v) => setState(() => _center = v),
                labelBuilder: (o) => o == kAllCenters
                    ? 'All centers'
                    : o == kFirmOnly
                        ? "Firm's own"
                        : centers.firstWhere((c) => c.value == o).label,
              ),
            ],
            if (canGroup) ...[
              const SizedBox(height: 8),
              FilterChips(
                options: const ['list', 'grouped'],
                value: _view,
                onChanged: (v) => setState(() => _view = v),
                labelBuilder: (o) => o == 'list' ? 'List' : (d.branchMode ? 'By engineer' : 'By center'),
              ),
            ],
            const SizedBox(height: 12),
            Expanded(
              child: RefreshIndicator(
                onRefresh: () => d.reload(['onSite', 'engineers']),
                child: list.isEmpty
                    ? ListView(
                        physics: const AlwaysScrollableScrollPhysics(),
                        children: [
                          if (d.errors.containsKey('onSite') && d.onSiteRequests.isEmpty)
                            ErrorRetry(message: d.errors['onSite']!, onRetry: () => d.reload(['onSite']))
                          else
                            EmptyState(icon: PhosphorIconsRegular.houseLine, text: d.onSiteRequests.isEmpty ? 'No on-site tickets yet.' : 'No on-site tickets match this filter.'),
                        ],
                      )
                    : canGroup && _view == 'grouped'
                        ? ListView(
                            physics: const AlwaysScrollableScrollPhysics(),
                            padding: const EdgeInsets.only(bottom: 90),
                            children: _grouped(context, d, list),
                          )
                        : ListView.separated(
                            physics: const AlwaysScrollableScrollPhysics(),
                            padding: const EdgeInsets.only(bottom: 90),
                            itemCount: list.length,
                            separatorBuilder: (_, _) => const SizedBox(height: 9),
                            itemBuilder: (context, i) => _row(context, d, list[i]),
                          ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  /// Service center, then the engineer who did (or holds) each job. Tap a heading to fold it.
  List<Widget> _grouped(BuildContext context, FirmData d, List<Map<String, dynamic>> jobs) {
    final out = <Widget>[];
    for (final center in groupJobsByCenterAndEngineer(jobs)) {
      final centerKey = 'c:${center.key}';
      final folded = _collapsed.contains(centerKey);
      // A center's manager has only their own center: skip its heading and go straight to engineers.
      if (!d.branchMode) {
        out.add(_GroupHeader(
          icon: center.kind == CenterKind.center ? PhosphorIconsRegular.buildings : (center.kind == CenterKind.firm ? PhosphorIconsRegular.users : PhosphorIconsRegular.hourglass),
          title: center.name,
          counts: _counts(center.open, center.closed),
          folded: folded,
          onTap: () => setState(() => folded ? _collapsed.remove(centerKey) : _collapsed.add(centerKey)),
        ));
        if (folded) continue;
      }
      for (final eng in center.engineers) {
        final engKey = 'e:${center.key}:${eng.key}';
        final engFolded = _collapsed.contains(engKey);
        out.add(_GroupHeader(
          icon: PhosphorIconsRegular.wrench,
          title: eng.engineerName,
          counts: _counts(eng.open, eng.closed),
          folded: engFolded,
          indent: !d.branchMode,
          onTap: () => setState(() => engFolded ? _collapsed.remove(engKey) : _collapsed.add(engKey)),
        ));
        if (engFolded) continue;
        for (final job in eng.jobs) {
          out.add(Padding(
            padding: EdgeInsets.only(left: d.branchMode ? 0 : 12, bottom: 9),
            child: _row(context, d, job),
          ));
        }
      }
    }
    return out;
  }

  static String _counts(int open, int closed) => [if (open > 0) '$open open', if (closed > 0) '$closed closed'].join(' · ');

  Widget _row(BuildContext context, FirmData d, Map<String, dynamic> r) {
    final status = '${r['status'] ?? 'open'}';
    final customer = (r['customerDetails'] as Map?) ?? {};
    return ScListRow(
      title: '${r['ticketId'] ?? 'On-site job'}',
      monoTitle: true,
      sub: '${customer['name'] ?? r['customerName'] ?? '—'} · ${customer['phone'] ?? r['phone'] ?? ''}',
      tag: ScTag.status(status),
      icon: PhosphorIconsRegular.wrench,
      flag: isUrgentTicket(r) ? 'Urgent' : null,
      meta: [
        fulfilledByTextOf(r) ?? '${r['assignedEngineerName'] ?? 'Unassigned'}',
        if (!d.branchMode && fulfilledByTextOf(r) == null && centerNameOf(r) != null) centerNameOf(r)!,
        if (needsPricing(r)) 'needs pricing',
      ].join(' · '),
      onTap: () async {
        final changed = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => OnsiteDetailScreen(job: r, engineers: d.engineers, centers: d.branches)));
        if (changed == true) d.reload(['onSite', 'engineers']);
      },
    );
  }

  Future<void> _createRequest(FirmData d) async {
    final created = await Navigator.of(context).push<bool>(
      MaterialPageRoute(builder: (_) => OnsiteTicketFormScreen(engineers: d.engineers, contacts: d.contacts, products: d.products)),
    );
    if (created == true) d.reload(['onSite', 'engineers', 'contacts']);
  }
}

class _GroupHeader extends StatelessWidget {
  const _GroupHeader({required this.icon, required this.title, required this.counts, required this.folded, required this.onTap, this.indent = false});
  final IconData icon;
  final String title;
  final String counts;
  final bool folded;
  final bool indent;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.fromLTRB(indent ? 12 : 0, 6, 0, 8),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadius.md),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Row(
            children: [
              Icon(icon, size: indent ? 15 : 17, color: indent ? AppColors.textMuted(0.6) : AppColors.accent),
              const SizedBox(width: 8),
              Expanded(child: Text(title, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: indent ? 12.5 : 13.5, fontWeight: FontWeight.w600))),
              if (counts.isNotEmpty) Text(counts, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.55))),
              const SizedBox(width: 6),
              Icon(folded ? PhosphorIconsRegular.caretRight : PhosphorIconsRegular.caretDown, size: 14, color: AppColors.textMuted(0.5)),
            ],
          ),
        ),
      ),
    );
  }
}
