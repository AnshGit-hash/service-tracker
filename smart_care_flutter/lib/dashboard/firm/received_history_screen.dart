import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/challan_export.dart';
import '../../core/challan_view.dart';
import '../../core/helpers.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/dynamic_form_sheet.dart';
import '../shared/error_retry.dart';
import 'firm_data.dart';

/// Every unit ever received back across all transport challans, flattened
/// into one searchable, date-filterable, exportable list with inline
/// reversal — mirrors the website's "Received History" tab
/// (components/transport-challan-view.tsx). Previously the only way to
/// reverse a mis-marked receive on mobile was to first find the specific
/// challan it was on and open its own detail sheet.
///
/// `receivedHistory` there is derived client-side from the same
/// `GET /api/firm-admin/transport-challans` list the Challans tab already
/// fetches — no separate backend endpoint exists, so this screen does the
/// same derivation instead of calling anything new.
class ReceivedHistoryScreen extends StatefulWidget {
  const ReceivedHistoryScreen({super.key, required this.challans});
  final List<Map<String, dynamic>> challans;

  @override
  State<ReceivedHistoryScreen> createState() => _ReceivedHistoryScreenState();
}

class _ReceivedHistoryScreenState extends State<ReceivedHistoryScreen> {
  late List<Map<String, dynamic>> _challans = widget.challans;
  bool _loading = false;
  String? _error;
  final _query = TextEditingController();
  DateTime? _from;
  DateTime? _to;

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final d = context.read<FirmData>();
    try {
      final res = await d.session.api.request('GET', '/api/firm-admin/transport-challans');
      _challans = normalizeItems(res.data);
      _error = null;
    } catch (e) {
      _error = friendlyError(e);
    }
    if (mounted) setState(() => _loading = false);
  }

  /// Flattened received items across every challan — same shape the website
  /// builds in its `receivedHistory` useMemo, newest first.
  List<Map<String, dynamic>> get _history {
    final rows = <Map<String, dynamic>>[];
    for (final c in _challans) {
      final items = (c['items'] as List? ?? []).cast<Map>();
      for (final item in items) {
        final receiveDetails = item['receiveDetails'];
        if (item['received'] == true && receiveDetails is Map) {
          rows.add({
            'challanId': recordId(c),
            'challanNumber': c['challanNumber'],
            'serviceCenterName': c['serviceCenterName'],
            'productName': item['productName'],
            'modelNo': item['modelNo'],
            'serialNumber': item['serialNumber'],
            'rmaCode': item['rmaCode'],
            'customerName': item['customerName'],
            'receivedAt': receiveDetails['receivedAt'],
            'action': receiveDetails['action'],
            'repairCost': receiveDetails['repairCost'] ?? 0,
            'remarks': receiveDetails['remarks'],
            'newSerialNumber': receiveDetails['newSerialNumber'],
          });
        }
      }
    }
    rows.sort((a, b) => '${b['receivedAt']}'.compareTo('${a['receivedAt']}'));
    return rows;
  }

  bool _inRange(dynamic value) {
    if (_from == null && _to == null) return true;
    final d = DateTime.tryParse('$value');
    if (d == null) return false;
    final day = DateTime(d.year, d.month, d.day);
    if (_from != null && day.isBefore(_from!)) return false;
    if (_to != null && day.isAfter(_to!)) return false;
    return true;
  }

  List<Map<String, dynamic>> get _filtered {
    final q = _query.text.trim().toLowerCase();
    return _history.where((item) {
      if (!_inRange(item['receivedAt'])) return false;
      if (q.isEmpty) return true;
      // Same five fields the website's filteredReceivedHistory checks —
      // notably not RMA code, even though it's shown in each row.
      return [item['challanNumber'], item['serviceCenterName'], item['productName'], item['serialNumber'], item['customerName']].any((v) => '${v ?? ''}'.toLowerCase().contains(q));
    }).toList();
  }

  Future<void> _pickDate({required bool isFrom}) async {
    final now = DateTime.now();
    final picked = await showDatePicker(
      context: context,
      initialDate: (isFrom ? _from : _to) ?? now,
      firstDate: DateTime(now.year - 5),
      lastDate: now,
    );
    if (picked == null) return;
    setState(() => isFrom ? _from = picked : _to = picked);
  }

  Future<void> _reverse(FirmData d, Map<String, dynamic> item) async {
    final body = await showDynamicFormSheet(
      context,
      title: 'Reverse received entry',
      subtitle: '${item['productName'] ?? ''} · ${item['serialNumber'] ?? ''}',
      submitLabel: 'Reverse',
      fields: const [FieldSpec('reason', 'Reason (optional)', multiline: true)],
    );
    if (body == null || !mounted) return;
    final ok = await d.send(
      'POST',
      '/api/firm-admin/transport-challans/reverse-receive',
      body: {'challanId': item['challanId'], 'serialNumber': item['serialNumber'], 'reason': body['reason']},
      success: 'Receive entry reversed.',
      refresh: false,
    );
    if (ok) await _load();
  }

  String _shortDate(DateTime dt) => '${dt.day.toString().padLeft(2, '0')}/${dt.month.toString().padLeft(2, '0')}/${dt.year}';

  Future<void> _export() async {
    final rows = _filtered;
    if (rows.isEmpty) {
      context.read<FirmData>().session.showToast('Nothing to export — no rows match the current filters.', error: true);
      return;
    }
    await exportReceivedHistoryToCsv(rows);
  }

  @override
  Widget build(BuildContext context) {
    final d = context.watch<FirmData>();
    final isFirmAdmin = d.session.user?.role == 'firmAdmin';
    final rows = _filtered;

    return Scaffold(
      appBar: AppHeader(
        title: 'Received history',
        subtitle: '${rows.length} of ${_history.length} received',
        actions: [ScIconButton(icon: PhosphorIconsRegular.fileXls, onTap: _export)],
      ),
      body: Padding(
        padding: const EdgeInsets.fromLTRB(14, 4, 14, 0),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ScSearchBar(controller: _query, hint: 'Challan, centre, product, serial, customer', onChanged: (_) => setState(() {})),
            const SizedBox(height: 10),
            Row(children: [
              Expanded(
                child: _DateChip(label: _from == null ? 'From' : _shortDate(_from!), onTap: () => _pickDate(isFrom: true), onClear: _from == null ? null : () => setState(() => _from = null)),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: _DateChip(label: _to == null ? 'To' : _shortDate(_to!), onTap: () => _pickDate(isFrom: false), onClear: _to == null ? null : () => setState(() => _to = null)),
              ),
            ]),
            const SizedBox(height: 12),
            Expanded(
              child: _loading && _challans.isEmpty
                  ? const Center(child: CircularProgressIndicator())
                  : RefreshIndicator(
                      onRefresh: _load,
                      child: rows.isEmpty
                          ? ListView(
                              physics: const AlwaysScrollableScrollPhysics(),
                              children: [
                                if (_error != null && _challans.isEmpty)
                                  ErrorRetry(message: _error!, onRetry: _load)
                                else
                                  EmptyState(icon: PhosphorIconsRegular.clockCounterClockwise, text: _history.isEmpty ? 'Nothing received back yet.' : 'No entries match.'),
                              ],
                            )
                          : ListView.separated(
                              physics: const AlwaysScrollableScrollPhysics(),
                              padding: const EdgeInsets.only(bottom: 24),
                              itemCount: rows.length,
                              separatorBuilder: (_, _) => const SizedBox(height: 9),
                              itemBuilder: (context, i) => _row(d, rows[i], isFirmAdmin),
                            ),
                    ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _row(FirmData d, Map<String, dynamic> item, bool isFirmAdmin) {
    final parts = [
      item['productName'],
      item['customerName'],
      item['rmaCode'],
      if ('${item['newSerialNumber'] ?? ''}'.isNotEmpty) 'new unit ${item['newSerialNumber']}',
    ].where((p) => '${p ?? ''}'.trim().isNotEmpty).join(' · ');
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Expanded(child: Text('${item['serialNumber'] ?? ''}', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500, fontFamily: 'monospace'))),
            ScTag(receiveActionLabel(item['action']), small: true),
          ]),
          const SizedBox(height: 4),
          Text(parts, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.6))),
          const SizedBox(height: 6),
          Text('${item['challanNumber'] ?? ''} · ${item['serviceCenterName'] ?? ''} · ${formatDateTime(item['receivedAt'])}', style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.45))),
          if ((item['repairCost'] as num? ?? 0) > 0 || '${item['remarks'] ?? ''}'.isNotEmpty) ...[
            const SizedBox(height: 6),
            Text(
              [if ((item['repairCost'] as num? ?? 0) > 0) 'Repair cost ${formatRupees(item['repairCost'])}', if ('${item['remarks'] ?? ''}'.isNotEmpty) '${item['remarks']}'].join(' · '),
              style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.55)),
            ),
          ],
          if (isFirmAdmin) ...[
            const SizedBox(height: 9),
            ScButton(label: 'Reverse', icon: PhosphorIconsRegular.arrowsClockwise, kind: ScButtonKind.secondary, dense: true, onTap: () => _reverse(d, item)),
          ],
        ],
      ),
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
