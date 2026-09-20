import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../core/onsite_parts.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../../../widgets/dynamic_form_sheet.dart';
import '../../shared/error_retry.dart';
import '../../shared/onsite_detail_screen.dart';
import '../firm_data.dart';

const _kOnSiteFilters = ['all', 'open', 'assigned', 'engineer_en_route', 'work_in_progress', 'on_hold', 'awaiting_part', 'closed', 'cancelled'];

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

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final d = context.watch<FirmData>();
    var list = d.onSiteRequests.where((r) => _status == 'all' || '${r['status']}' == _status).toList();
    final q = _query.text.trim().toLowerCase();
    if (q.isNotEmpty) list = list.where((r) => prettyJson(r).toLowerCase().contains(q)).toList();
    final open = d.onSiteRequests.where((j) => !['closed', 'cancelled'].contains('${j['status']}')).length;

    return Scaffold(
      appBar: AppHeader(title: 'On-site service', subtitle: '${d.onSiteRequests.length} ${d.onSiteRequests.length == 1 ? 'ticket' : 'tickets'} · $open open'),
      floatingActionButton: FloatingActionButton(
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

  Widget _row(BuildContext context, FirmData d, Map<String, dynamic> r) {
    final status = '${r['status'] ?? 'open'}';
    final customer = (r['customerDetails'] as Map?) ?? {};
    return ScListRow(
      title: '${r['ticketId'] ?? 'On-site job'}',
      monoTitle: true,
      sub: '${customer['name'] ?? r['customerName'] ?? '—'} · ${customer['phone'] ?? r['phone'] ?? ''}',
      tag: ScTag.status(status),
      icon: PhosphorIconsRegular.wrench,
      meta: needsPricing(r) ? '${r['assignedEngineerName'] ?? 'Unassigned'} · needs pricing' : '${r['assignedEngineerName'] ?? 'Unassigned'}',
      onTap: () async {
        final changed = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => OnsiteDetailScreen(job: r, engineers: d.engineers)));
        if (changed == true) d.reload(['onSite', 'engineers']);
      },
    );
  }

  Future<void> _createRequest(FirmData d) async {
    final body = await showDynamicFormSheet(context, title: 'New on-site request', submitLabel: 'Create ticket', fields: const [
      FieldSpec('customerName', 'Customer name', required: true),
      FieldSpec('phone', 'Phone', required: true),
      FieldSpec('alternatePhone', 'Alternate phone'),
      FieldSpec('address', 'Address', required: true, multiline: true),
      FieldSpec('pincode', 'Pincode'),
      FieldSpec('productName', 'Product name'),
      FieldSpec('model', 'Model'),
      FieldSpec('serialNumber', 'Serial number'),
      FieldSpec('problemDescription', 'Problem description', required: true, multiline: true),
    ]);
    if (body == null) return;
    await d.send('POST', '/api/on-site/requests', body: {
      'customerDetails': {'name': body['customerName'], 'phone': body['phone'], 'alternatePhone': body['alternatePhone'], 'address': body['address'], 'pincode': body['pincode']},
      'productDetails': {'name': body['productName'], 'model': body['model'], 'serialNumber': body['serialNumber'], 'problemDescription': body['problemDescription']},
    }, success: 'On-site request created.', reloadKeys: ['onSite']);
  }
}
