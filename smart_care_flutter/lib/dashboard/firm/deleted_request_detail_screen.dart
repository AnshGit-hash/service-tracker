import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/helpers.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../shared/error_retry.dart';
import 'firm_data.dart';

/// Read-only view of a deleted service request — mirrors the website's
/// `DeletedRequestDetailsModal`. `GET /api/firm-admin/deleted-logs/{id}`
/// returns the same full shape as a live request (plus `deletedAt`/`deletedBy`),
/// so this shows requester info, the billing snapshot at deletion, every
/// serviced product/item, payments recorded before deletion, and the full
/// status history — none of which the plain deletion-log list row shows.
/// firmAdmin only, same as the list itself.
class DeletedRequestDetailScreen extends StatefulWidget {
  const DeletedRequestDetailScreen({super.key, required this.id});
  final String id;
  @override
  State<DeletedRequestDetailScreen> createState() => _DeletedRequestDetailScreenState();
}

class _DeletedRequestDetailScreenState extends State<DeletedRequestDetailScreen> {
  Map<String, dynamic>? _r;
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    final api = context.read<FirmData>().session.api;
    try {
      final res = await api.request('GET', '/api/firm-admin/deleted-logs/${widget.id}');
      setState(() => _r = Map<String, dynamic>.from(res.data as Map));
    } catch (e) {
      setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) return const Scaffold(body: Center(child: CircularProgressIndicator()));
    if (_error != null || _r == null) {
      return Scaffold(appBar: const AppHeader(title: 'Deleted request'), body: Center(child: ErrorRetry(message: _error ?? 'Not found', onRetry: _load)));
    }
    final r = _r!;
    final requester = r['requesterInfo'] as Map? ?? {};
    final collectible = (r['collectible'] as Map?) ?? const {};
    final products = (r['servicedProducts'] as List? ?? []).cast<Map>();
    final payments = (r['payments'] as List? ?? []).cast<Map>();
    final statusUpdates = (r['statusUpdates'] as List? ?? []).cast<Map>();

    return Scaffold(
      appBar: AppHeader(title: '${r['rmaCode'] ?? 'Deleted request'}', subtitle: 'Deleted by ${r['deletedBy'] ?? 'Unknown'} · ${formatDate(r['deletedAt'])}'),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
        children: [
          Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(color: AppColors.dangerBg, borderRadius: BorderRadius.circular(AppRadius.sm)),
            child: Row(children: [
              const Icon(PhosphorIconsRegular.trash, size: 16, color: AppColors.dangerFg),
              const SizedBox(width: 8),
              Expanded(child: Text('This request no longer exists — shown for audit only.', style: TextStyle(fontSize: 11.5, color: AppColors.dangerFg))),
            ]),
          ),
          const SizedBox(height: 22),
          const SectionLabel('Requester'),
          FactCard(rows: [
            FactRow(k: requester['type'] == 'dealer' ? 'Dealer' : 'Customer', v: '${requester['name'] ?? '—'}'),
            FactRow(k: 'Phone', v: '${requester['phone'] ?? '—'}'),
            FactRow(k: 'Created', v: '${formatDate(r['createdAt'])} by ${r['createdBy'] ?? 'Unknown'}'),
            FactRow(k: 'Last updated', v: formatDate(r['updatedAt'])),
          ]),
          const SizedBox(height: 22),
          const SectionLabel('Billing snapshot at deletion'),
          FactCard(rows: [
            FactRow(k: 'Service charge', v: formatRupees(collectible['serviceCharge'] ?? 0)),
            FactRow(k: 'Courier charge', v: formatRupees(collectible['courierCharge'] ?? 0)),
            FactRow(k: 'Amount collected', v: formatRupees(collectible['amountCollected'] ?? 0)),
            FactRow(k: 'Balance due at deletion', v: formatRupees(collectible['balanceDue'] ?? 0)),
          ]),
          const SizedBox(height: 22),
          const SectionLabel('Serviced products'),
          if (products.isEmpty)
            Text('No products recorded.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.5)))
          else
            ...products.map((p) => _productBlock(p)),
          if (payments.isNotEmpty) ...[
            const SizedBox(height: 22),
            const SectionLabel('Payments recorded'),
            ...payments.map((p) => Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: FactRow(k: '${formatRupees(p['amount'])} · ${labelize('${p['paymentMode'] ?? ''}')}', v: formatDate(p['collectedAt'])),
                )),
          ],
          const SizedBox(height: 22),
          const SectionLabel('Status history (at time of deletion)'),
          RmaTimeline(entries: statusUpdates.map((u) => (label: labelize('${u['status'] ?? ''}'), at: formatDate(u['updatedAt']), note: '${(u['details'] as Map?)?['notes'] ?? ''}', by: '${u['updatedBy'] ?? ''}')).toList()),
        ],
      ),
    );
  }

  Widget _productBlock(Map p) {
    final items = (p['items'] as List? ?? []).cast<Map>();
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('${p['productName'] ?? ''} · ${p['modelNo'] ?? ''}', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500)),
          Text('${p['companyName'] ?? ''}', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.55))),
          const SizedBox(height: 8),
          ...items.map((it) => Padding(
                padding: const EdgeInsets.only(bottom: 7),
                child: Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.sm), border: Border.all(color: AppColors.neutral800)),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('${it['serialNumber'] ?? 'N/A'} · ${labelize('${it['status'] ?? ''}')} · ${it['inWarranty'] == true ? 'In warranty' : 'Out of warranty'}', style: const TextStyle(fontSize: 12)),
                      if ('${it['problemDescription'] ?? ''}'.isNotEmpty)
                        Padding(padding: const EdgeInsets.only(top: 3), child: Text('${it['problemDescription']}', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.6)))),
                    ],
                  ),
                ),
              )),
        ],
      ),
    );
  }
}
