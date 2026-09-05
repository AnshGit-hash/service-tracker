import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../../../widgets/dynamic_form_sheet.dart';
import '../../shared/onsite_detail_screen.dart';
import '../firm_data.dart';

const _kOnSiteFilters = ['all', 'open', 'assigned', 'engineer_en_route', 'work_in_progress', 'on_hold', 'closed', 'cancelled'];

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
  Widget build(BuildContext context) {
    super.build(context);
    final d = context.watch<FirmData>();
    var list = d.onSiteRequests.where((r) => _status == 'all' || '${r['status']}' == _status).toList();
    final q = _query.text.trim().toLowerCase();
    if (q.isNotEmpty) list = list.where((r) => prettyJson(r).toLowerCase().contains(q)).toList();

    return Scaffold(
      appBar: const AppHeader(title: 'On-site service'),
      floatingActionButton: FloatingActionButton(
        backgroundColor: AppColors.accent,
        foregroundColor: Colors.white,
        onPressed: () => _createRequest(d),
        child: const Icon(PhosphorIconsRegular.plus),
      ),
      body: Padding(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 0),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(children: [
              Expanded(child: ScSearchBar(controller: _query, hint: 'Ticket, customer, engineer', onChanged: (_) => setState(() {}))),
              const SizedBox(width: 8),
              ScIconButton(icon: PhosphorIconsRegular.userPlus, onTap: () => _enrollEngineer(d)),
            ]),
            const SizedBox(height: 10),
            FilterChips(options: _kOnSiteFilters, value: _status, onChanged: (v) => setState(() => _status = v)),
            if (d.engineers.isNotEmpty) ...[
              const SizedBox(height: 12),
              SizedBox(
                height: 78,
                child: ListView.separated(
                  scrollDirection: Axis.horizontal,
                  itemCount: d.engineers.length,
                  separatorBuilder: (_, _) => const SizedBox(width: 8),
                  itemBuilder: (context, i) => _engineerCard(d, d.engineers[i]),
                ),
              ),
            ],
            const SizedBox(height: 12),
            Expanded(
              child: list.isEmpty
                  ? ListView(children: const [EmptyState(icon: PhosphorIconsRegular.houseLine, text: 'No on-site tickets match this filter.')])
                  : ListView.separated(
                      padding: const EdgeInsets.only(bottom: 90),
                      itemCount: list.length,
                      separatorBuilder: (_, _) => const SizedBox(height: 9),
                      itemBuilder: (context, i) => _row(context, d, list[i]),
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
      sub: '${customer['name'] ?? r['customerName'] ?? '—'} · ${customer['phone'] ?? r['phone'] ?? ''}',
      tag: ScTag.status(status),
      icon: PhosphorIconsRegular.houseLine,
      meta: '${r['assignedEngineerName'] ?? 'Unassigned'}',
      onTap: () async {
        final changed = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => OnsiteDetailScreen(job: r, engineers: d.engineers)));
        if (changed == true) d.fetchAll();
      },
    );
  }

  Widget _engineerCard(FirmData d, Map<String, dynamic> e) {
    final active = e['status'] != 'inactive';
    return Container(
      width: 190,
      padding: const EdgeInsets.all(11),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Expanded(child: Text('${e['name'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w500))),
            PopupMenuButton<String>(
              icon: Icon(PhosphorIconsRegular.caretRight, size: 14, color: AppColors.textMuted(0.4)),
              padding: EdgeInsets.zero,
              color: AppColors.surface,
              onSelected: (v) {
                if (v == 'edit') _editEngineer(d, e);
                if (v == 'toggle') d.send('PATCH', '/api/firm-admin/engineers/${recordId(e)}/status', body: {'status': active ? 'inactive' : 'active'}, success: 'Engineer status updated.');
                if (v == 'delete') _deleteEngineer(d, e);
              },
              itemBuilder: (context) => [
                const PopupMenuItem(value: 'edit', child: Text('Edit')),
                PopupMenuItem(value: 'toggle', child: Text(active ? 'Deactivate' : 'Activate')),
                const PopupMenuItem(value: 'delete', child: Text('Delete')),
              ],
            ),
          ]),
          const SizedBox(height: 2),
          Text('${e['phone'] ?? ''}', style: TextStyle(fontSize: 10.5, color: AppColors.textMuted(0.5))),
          Text('${e['area'] ?? ''} ${e['pincode'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 10.5, color: AppColors.textMuted(0.4))),
        ],
      ),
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
    }, success: 'On-site request created.');
  }

  Future<void> _enrollEngineer(FirmData d) async {
    final body = await showDynamicFormSheet(context, title: 'Enroll engineer', submitLabel: 'Enroll', fields: const [
      FieldSpec('name', 'Name', required: true),
      FieldSpec('phone', 'Phone', required: true),
      FieldSpec('email', 'Email'),
      FieldSpec('password', 'Password', required: true, obscure: true),
      FieldSpec('address', 'Address', required: true),
      FieldSpec('area', 'Area'),
      FieldSpec('pincode', 'Pincode'),
    ]);
    if (body != null) await d.send('POST', '/api/firm-admin/engineers', body: body, success: 'Engineer enrolled.');
  }

  Future<void> _editEngineer(FirmData d, Map<String, dynamic> e) async {
    final body = await showDynamicFormSheet(context, title: 'Edit engineer', submitLabel: 'Save', initial: e.map((k, v) => MapEntry(k, '$v')), fields: const [
      FieldSpec('name', 'Name', required: true),
      FieldSpec('phone', 'Phone', required: true),
      FieldSpec('email', 'Email'),
      FieldSpec('password', 'New password (optional)', obscure: true),
      FieldSpec('address', 'Address'),
      FieldSpec('area', 'Area'),
      FieldSpec('pincode', 'Pincode'),
    ]);
    if (body != null) await d.send('PATCH', '/api/firm-admin/engineers/${recordId(e)}', body: body, success: 'Engineer updated.');
  }

  Future<void> _deleteEngineer(FirmData d, Map<String, dynamic> e) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        backgroundColor: AppColors.surface,
        title: Text('Delete ${e['name']}?'),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('Cancel')),
          TextButton(onPressed: () => Navigator.of(context).pop(true), child: const Text('Delete')),
        ],
      ),
    );
    if (ok == true) await d.send('DELETE', '/api/firm-admin/engineers/${recordId(e)}', success: 'Engineer deleted.');
  }
}
