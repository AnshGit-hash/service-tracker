import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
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

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final d = context.watch<FirmData>();
    var list = d.serviceRequests.where((r) => _status == 'all' || '${r['status']}' == _status).toList();
    final q = _query.text.trim().toLowerCase();
    if (q.isNotEmpty) list = list.where((r) => prettyJson(r).toLowerCase().contains(q)).toList();

    return Scaffold(
      appBar: const AppHeader(title: 'Service requests'),
      floatingActionButton: FloatingActionButton(
        backgroundColor: AppColors.accent,
        foregroundColor: Colors.white,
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
                Expanded(child: ScSearchBar(controller: _query, hint: 'RMA code, customer, serial', onChanged: (_) => setState(() {}))),
                const SizedBox(width: 8),
                ScIconButton(icon: PhosphorIconsRegular.chartBar, onTap: () => showCollectionsReportSheet(context)),
                const SizedBox(width: 8),
                ScIconButton(icon: PhosphorIconsRegular.clipboardText, onTap: () => showDailyReportSheet(context)),
              ],
            ),
            const SizedBox(height: 10),
            FilterChips(options: _kRequestFilters, value: _status, onChanged: (v) => setState(() => _status = v)),
            const SizedBox(height: 12),
            Expanded(
              child: list.isEmpty
                  ? ListView(children: const [EmptyState(icon: PhosphorIconsRegular.tray, text: 'No requests match this filter.')])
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
    return ScListRow(
      title: '${r['rmaCode'] ?? ''}',
      sub: '${requester['name'] ?? ''} · $firstProduct$more',
      tag: ScTag.status(status),
      icon: PhosphorIconsRegular.clock,
      meta: formatDate(r['createdAt']),
      flag: collectible['balanceDue'] != null && (collectible['balanceDue'] as num? ?? 0) > 0 ? '₹${collectible['balanceDue']} due' : null,
      onTap: () {
        final firmData = context.read<FirmData>();
        Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChangeNotifierProvider.value(value: firmData, child: RequestDetailScreen(id: recordId(r)))));
      },
    );
  }
}
