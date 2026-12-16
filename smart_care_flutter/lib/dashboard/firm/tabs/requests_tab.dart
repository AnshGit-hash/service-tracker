import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../core/rma_export.dart';
import '../../../core/rma_row.dart';
import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../../../widgets/scan_screen.dart';
import '../../shared/error_retry.dart';
import '../firm_data.dart';
import '../request_detail_screen.dart';
import '../request_wizard_screen.dart';
import '../report_sheets.dart';
import '../../shared/access_notice.dart';

const _kRequestFilters = ['all', 'in_for_service', 'gone_for_service', 'in_house_repair', 'back_from_service', 'same_day_replacement', 'rejected_for_service', 'closed'];

class RequestsTab extends StatefulWidget {
  const RequestsTab({super.key});
  @override
  State<RequestsTab> createState() => _RequestsTabState();
}

class _RequestsTabState extends State<RequestsTab> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true;

  final _query = TextEditingController();
  String _status = 'all';
  DateTime? _from;
  DateTime? _to;
  bool _exporting = false;

  /// An RMA code opens that RMA; anything else (a serial) filters the list.
  Future<void> _scan(FirmData d) async {
    final code = await scanCode(context);
    if (code == null || !mounted) return;
    if (looksLikeRmaCode(code)) {
      final match = d.serviceRequests.where((r) => '${r['rmaCode']}'.toUpperCase() == code.toUpperCase()).firstOrNull;
      if (match != null) {
        Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChangeNotifierProvider.value(value: d, child: RequestDetailScreen(id: recordId(match)))));
        return;
      }
    }
    setState(() => _query.text = code);
  }

  bool _inDateRange(Map<String, dynamic> r) {
    if (_from == null && _to == null) return true;
    final createdAt = DateTime.tryParse('${r['createdAt']}');
    if (createdAt == null) return false;
    final day = DateTime(createdAt.year, createdAt.month, createdAt.day);
    if (_from != null && day.isBefore(_from!)) return false;
    if (_to != null && day.isAfter(_to!)) return false;
    return true;
  }

  Future<void> _pickDate({required bool isFrom}) async {
    final now = DateTime.now();
    final picked = await showDatePicker(context: context, initialDate: (isFrom ? _from : _to) ?? now, firstDate: DateTime(now.year - 5), lastDate: now);
    if (picked == null) return;
    setState(() => isFrom ? _from = picked : _to = picked);
  }

  String _shortDate(DateTime dt) => '${dt.day.toString().padLeft(2, '0')}/${dt.month.toString().padLeft(2, '0')}/${dt.year}';

  /// Exports the currently filtered/searched list — mirrors the website's
  /// export button, which also exports the filtered result set, not just
  /// one RMA at a time (rma_export.dart's exportRmaToXlsx is per-RMA).
  Future<void> _export(List<Map<String, dynamic>> list) async {
    final d = context.read<FirmData>();
    if (list.isEmpty) {
      d.session.showToast('Nothing to export — no requests match the current filters.', error: true);
      return;
    }
    setState(() => _exporting = true);
    try {
      final dateLabel = _from != null && _to != null
          ? '${_shortDate(_from!)} to ${_shortDate(_to!)}'
          : _from != null
              ? 'from ${_shortDate(_from!)}'
              : _to != null
                  ? 'until ${_shortDate(_to!)}'
                  : 'All dates';
      await exportServiceRequestsToXlsx(list, statusFilterLabel: _status == 'all' ? 'All Statuses' : statusLabel(_status, rma: true), dateRangeLabel: dateLabel);
    } catch (e) {
      if (mounted) d.session.showToast(friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _exporting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final d = context.watch<FirmData>();
    var list = d.serviceRequests.where((r) => _status == 'all' || '${r['status']}' == _status).where(_inDateRange).toList();
    final q = _query.text.trim().toLowerCase();
    if (q.isNotEmpty) list = list.where((r) => prettyJson(r).toLowerCase().contains(q)).toList();

    return Scaffold(
      appBar: AppHeader(
        title: 'Service requests',
        subtitle: '${d.serviceRequests.length} ${d.serviceRequests.length == 1 ? 'RMA' : 'RMAs'}',
        actions: [ScIconButton(icon: _exporting ? PhosphorIconsRegular.circleNotch : PhosphorIconsRegular.fileXls, onTap: _exporting ? null : () => _export(list))],
      ),
      floatingActionButton: WriteFab(
        onPressed: () {
          final firmData = context.read<FirmData>();
          Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChangeNotifierProvider.value(value: firmData, child: const RequestWizardScreen())));
        },
        child: const Icon(PhosphorIconsRegular.plus),
      ),
      body: Padding(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 0),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(child: ScSearchBar(controller: _query, hint: 'RMA code, customer, serial', onScan: () => _scan(d), onChanged: (_) => setState(() {}))),
                // Both report endpoints are firmAdmin-only on the backend (they
                // expose firm-wide revenue) — showing these to an employee just
                // gets them a 403, so hide them here to match.
                if (d.session.user?.role == 'firmAdmin') ...[
                  const SizedBox(width: 8),
                  ScIconButton(icon: PhosphorIconsRegular.chartBar, onTap: () => showCollectionsReportSheet(context)),
                  const SizedBox(width: 8),
                  ScIconButton(icon: PhosphorIconsRegular.clipboardText, onTap: () => showDailyReportSheet(context)),
                ],
              ],
            ),
            const SizedBox(height: 10),
            Row(children: [
              Expanded(child: _DateChip(label: _from == null ? 'From' : _shortDate(_from!), onTap: () => _pickDate(isFrom: true), onClear: _from == null ? null : () => setState(() => _from = null))),
              const SizedBox(width: 8),
              Expanded(child: _DateChip(label: _to == null ? 'To' : _shortDate(_to!), onTap: () => _pickDate(isFrom: false), onClear: _to == null ? null : () => setState(() => _to = null))),
            ]),
            const SizedBox(height: 10),
            FilterChips(options: _kRequestFilters, value: _status, labelBuilder: (o) => statusLabel(o, rma: true), onChanged: (v) => setState(() => _status = v)),
            const SizedBox(height: 12),
            Expanded(
              child: list.isEmpty
                  ? d.errors.containsKey('requests') && d.serviceRequests.isEmpty
                      ? Center(child: ErrorRetry(message: d.errors['requests']!, onRetry: () => d.reload(['requests'])))
                      : ListView(children: const [EmptyState(icon: PhosphorIconsRegular.tray, text: 'No requests match this filter.')])
                  : ListView.separated(
                      padding: const EdgeInsets.only(bottom: 90),
                      itemCount: list.length,
                      separatorBuilder: (_, _) => const SizedBox(height: 9),
                      itemBuilder: (context, i) => _requestRow(context, list[i]),
                    ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _requestRow(BuildContext context, Map<String, dynamic> r) {
    final status = '${r['status'] ?? 'in_for_service'}';
    final products = (r['servicedProducts'] as List? ?? []).cast<Map>();
    final firstProduct = products.isNotEmpty ? '${products.first['productName'] ?? ''}' : '';
    final more = products.length > 1 ? ' + ${products.length - 1} more' : '';
    final requester = r['requesterInfo'] as Map? ?? {};
    final collectible = r['collectible'] as Map? ?? {};
    final lines = rmaRowLines(code: r['rmaCode'], customer: requester['name'], detail: '$firstProduct$more');
    return ScListRow(
      title: lines.title,
      monoTitle: lines.titleIsCode,
      sub: lines.sub,
      tag: ScTag.status(status, rma: true),
      icon: PhosphorIconsRegular.clock,
      meta: formatDate(r['createdAt']),
      flag: collectible['balanceDue'] != null && (collectible['balanceDue'] as num? ?? 0) > 0 ? '${formatRupees(collectible['balanceDue'])} due' : null,
      onTap: () {
        final firmData = context.read<FirmData>();
        Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChangeNotifierProvider.value(value: firmData, child: RequestDetailScreen(id: recordId(r)))));
      },
    );
  }
}

class _DateChip extends StatelessWidget {
  const _DateChip({required this.label, required this.onTap, this.onClear});
  final String label;
  final VoidCallback onTap;
  final VoidCallback? onClear;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadius.md),
        child: Container(
          height: 40,
          padding: const EdgeInsets.symmetric(horizontal: 11),
          decoration: BoxDecoration(color: AppColors.surface, border: Border.all(color: AppColors.divider), borderRadius: BorderRadius.circular(AppRadius.md)),
          child: Row(children: [
            Icon(PhosphorIconsRegular.calendarBlank, size: 15, color: AppColors.textMuted(0.5)),
            const SizedBox(width: 7),
            Expanded(child: Text(label, style: const TextStyle(fontSize: 12.5))),
            if (onClear != null) GestureDetector(onTap: onClear, child: Icon(PhosphorIconsRegular.x, size: 14, color: AppColors.textMuted(0.5))),
          ]),
        ),
      ),
    );
  }
}
