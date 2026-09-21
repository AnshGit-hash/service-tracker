import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../core/rma_row.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../../../widgets/scan_screen.dart';
import '../../shared/error_retry.dart';
import '../firm_data.dart';
import '../request_detail_screen.dart';
import '../request_wizard_screen.dart';
import '../report_sheets.dart';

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

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final d = context.watch<FirmData>();
    var list = d.serviceRequests.where((r) => _status == 'all' || '${r['status']}' == _status).toList();
    final q = _query.text.trim().toLowerCase();
    if (q.isNotEmpty) list = list.where((r) => prettyJson(r).toLowerCase().contains(q)).toList();

    return Scaffold(
      appBar: AppHeader(title: 'Service requests', subtitle: '${d.serviceRequests.length} ${d.serviceRequests.length == 1 ? 'RMA' : 'RMAs'}'),
      floatingActionButton: FloatingActionButton(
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
                const SizedBox(width: 8),
                ScIconButton(icon: PhosphorIconsRegular.chartBar, onTap: () => showCollectionsReportSheet(context)),
                const SizedBox(width: 8),
                ScIconButton(icon: PhosphorIconsRegular.clipboardText, onTap: () => showDailyReportSheet(context)),
              ],
            ),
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
