import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/helpers.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/sheet_scaffold.dart';
import 'firm_data.dart';

Future<void> showCollectionsReportSheet(BuildContext context) {
  return showScSheet(
    context,
    title: 'Collections',
    subtitle: 'Payment ledger',
    child: ChangeNotifierProvider.value(value: context.read<FirmData>(), child: const _CollectionsReportSheetContent()),
  );
}

/// A date-range filter on top of the same report the website's Collections
/// tab shows (`/api/firm-admin/reports/collections`, `from`/`to` params) —
/// the mobile sheet previously always fetched the backend's default range
/// with no way to pick a custom one.
class _CollectionsReportSheetContent extends StatefulWidget {
  const _CollectionsReportSheetContent();
  @override
  State<_CollectionsReportSheetContent> createState() => _CollectionsReportSheetContentState();
}

class _CollectionsReportSheetContentState extends State<_CollectionsReportSheetContent> {
  DateTime? _from;
  DateTime? _to;
  bool _loading = true;
  String? _error;
  Map<String, dynamic>? _data;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final api = context.read<FirmData>().session.api;
    try {
      final res = await api.request('GET', '/api/firm-admin/reports/collections', query: {
        if (_from != null) 'from': dateInput(_from),
        if (_to != null) 'to': dateInput(_to),
      });
      setState(() {
        _data = Map<String, dynamic>.from(res.data as Map);
        _error = null;
      });
    } catch (e) {
      setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _pickDate({required bool isFrom}) async {
    final now = DateTime.now();
    final picked = await showDatePicker(context: context, initialDate: (isFrom ? _from : _to) ?? now, firstDate: DateTime(now.year - 5), lastDate: now);
    if (picked == null) return;
    setState(() => isFrom ? _from = picked : _to = picked);
  }

  String _shortDate(DateTime dt) => '${dt.day.toString().padLeft(2, '0')}/${dt.month.toString().padLeft(2, '0')}/${dt.year}';

  @override
  Widget build(BuildContext context) {
    final data = _data;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(children: [
          Expanded(child: _ReportDateChip(label: _from == null ? 'From' : _shortDate(_from!), onTap: () => _pickDate(isFrom: true), onClear: _from == null ? null : () => setState(() => _from = null))),
          const SizedBox(width: 8),
          Expanded(child: _ReportDateChip(label: _to == null ? 'To' : _shortDate(_to!), onTap: () => _pickDate(isFrom: false), onClear: _to == null ? null : () => setState(() => _to = null))),
          const SizedBox(width: 8),
          ScIconButton(icon: _loading ? PhosphorIconsRegular.circleNotch : PhosphorIconsRegular.arrowsClockwise, onTap: _loading ? null : _load),
        ]),
        const SizedBox(height: 16),
        if (_error != null)
          Text(_error!, style: const TextStyle(fontSize: 12, color: AppColors.dangerText))
        else if (data == null)
          const Center(child: Padding(padding: EdgeInsets.symmetric(vertical: 20), child: CircularProgressIndicator()))
        else ...[
          Row(children: [
            Expanded(
              child: KpiTile(label: 'Total collected', value: formatRupees(data['totalCollected'] ?? 0), sub: '${data['paymentCount'] ?? 0} payments'),
            ),
          ]),
          const SizedBox(height: 16),
          const SectionLabel('By customer'),
          ...((data['byCustomer'] as List? ?? []).cast<Map>().map((c) => Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: FactRow(k: '${c['customerName'] ?? ''}', v: formatRupees(c['total'] ?? 0)),
              ))),
          if ((data['byCustomer'] as List? ?? []).isEmpty) const EmptyState(icon: PhosphorIconsRegular.wallet, text: 'No payments in range.', padding: EdgeInsets.symmetric(vertical: 12)),
        ],
      ],
    );
  }
}

class _ReportDateChip extends StatelessWidget {
  const _ReportDateChip({required this.label, required this.onTap, this.onClear});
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

Future<void> showDailyReportSheet(BuildContext context) async {
  final api = context.read<FirmData>().session.api;
  Map<String, dynamic>? data;
  String? error;
  try {
    final res = await api.request('GET', '/api/firm-admin/reports/daily');
    data = Map<String, dynamic>.from(res.data as Map);
  } catch (e) {
    error = friendlyError(e);
  }
  if (!context.mounted) return;
  showScSheet(
    context,
    title: "Today's report",
    child: error != null
        ? Text(error, style: const TextStyle(fontSize: 12, color: AppColors.dangerText))
        : Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const SectionLabel('New requests'),
              ...((data!['newRequests'] as List? ?? []).cast<Map>().map((r) => Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: FactRow(k: '${r['rmaCode'] ?? ''}', v: '${r['customerName'] ?? ''}'),
                  ))),
              if ((data['newRequests'] as List? ?? []).isEmpty) Padding(padding: const EdgeInsets.only(bottom: 12), child: Text('None yet today.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.5)))),
              const SizedBox(height: 14),
              const SectionLabel("Today's status updates"),
              ...((data['todaysUpdates'] as List? ?? []).cast<Map>().map((u) => Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: FactRow(k: '${u['rmaCode'] ?? ''} · ${u['serialNumber'] ?? ''}', v: labelize('${u['newStatus'] ?? ''}')),
                  ))),
              if ((data['todaysUpdates'] as List? ?? []).isEmpty) Text('No updates yet today.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.5))),
            ],
          ),
  );
}
