import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/api_client.dart';
import '../core/helpers.dart';
import '../core/session.dart';
import '../dashboard/shared/service_timeline.dart';
import '../theme/app_theme.dart';
import '../theme/ph_icons.dart';
import '../widgets/common.dart';
import '../widgets/scan_screen.dart';

class TrackScreen extends StatefulWidget {
  const TrackScreen({super.key});
  @override
  State<TrackScreen> createState() => _TrackScreenState();
}

class _TrackScreenState extends State<TrackScreen> {
  final _code = TextEditingController();
  bool _searching = false;
  String? _error;
  Map<String, dynamic>? _result;

  Future<void> _run() async {
    final code = _code.text.trim();
    if (code.isEmpty) return;
    setState(() {
      _searching = true;
      _error = null;
      _result = null;
    });
    final api = context.read<AppSession>().api;
    try {
      final res = await api.request('GET', '/api/public/service-requests/${pathSeg(code.toUpperCase())}');
      if (!mounted) return;
      setState(() => _result = Map<String, dynamic>.from(res.data as Map));
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e is ApiException && e.statusCode == 404 ? 'No repair found with that RMA code.' : friendlyError(e));
    } finally {
      if (mounted) setState(() => _searching = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: const AppHeader(title: 'Track a repair', subtitle: 'Public status lookup'),
      body: Padding(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 18),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(children: [
              Expanded(
                child: Container(
              height: 46,
              padding: const EdgeInsets.symmetric(horizontal: 13),
              decoration: BoxDecoration(color: AppColors.surface, border: Border.all(color: AppColors.divider), borderRadius: BorderRadius.circular(AppRadius.md)),
              alignment: Alignment.centerLeft,
              child: TextField(
                controller: _code,
                textCapitalization: TextCapitalization.characters,
                style: const TextStyle(fontSize: 15, fontFamily: 'Menlo', fontFamilyFallback: ['monospace'], letterSpacing: 0.4, color: AppColors.text),
                decoration: InputDecoration(isDense: true, border: InputBorder.none, hintText: 'e.g. 2026-1A2B3C', hintStyle: TextStyle(color: AppColors.textMuted(0.4))),
                onSubmitted: (_) => _run(),
              ),
                ),
              ),
              const SizedBox(width: 9),
              ScIconButton(
                icon: PhosphorIconsRegular.scan,
                onTap: () async {
                  final v = await scanCode(context, title: 'Scan the RMA slip');
                  if (v == null || !mounted) return;
                  _code.text = v.toUpperCase();
                  _run();
                },
              ),
            ]),
            const SizedBox(height: 10),
            ScButton(label: _searching ? 'Searching…' : 'Track repair', expand: true, onTap: _searching ? null : _run),
            Expanded(
              child: _searching
                  ? const SizedBox()
                  : _error != null
                      ? EmptyState(icon: PhosphorIconsRegular.magnifyingGlass, text: _error!, padding: const EdgeInsets.only(top: 52))
                      : _result == null
                          ? const EmptyState(icon: PhosphorIconsRegular.magnifyingGlass, text: 'Enter the RMA code from your service slip.\nNo account needed.', padding: EdgeInsets.only(top: 52))
                          : _resultCard(_result!),
            ),
          ],
        ),
      ),
    );
  }

  Widget _resultCard(Map<String, dynamic> r) {
    final firm = r['firmInfo'] as Map? ?? {};
    final products = (r['servicedProducts'] as List? ?? []).cast<Map>();
    final status = '${r['status'] ?? 'in_for_service'}';
    return SingleChildScrollView(
      padding: const EdgeInsets.only(top: 20, bottom: 24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Expanded(child: Text('${r['rmaCode'] ?? ''}', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w500, fontFamily: 'Menlo', fontFamilyFallback: ['monospace'], letterSpacing: 0.2))),
            ScTag.status(status, rma: true),
          ]),
          if ('${firm['name'] ?? ''}'.isNotEmpty) ...[
            const SizedBox(height: 4),
            Text('${firm['name']}', style: TextStyle(fontSize: 12.5, color: AppColors.textMuted(0.55))),
          ],
          const SizedBox(height: 18),
          Container(
            padding: const EdgeInsets.fromLTRB(14, 16, 14, 14),
            decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(10), border: Border.all(color: AppColors.neutral800)),
            child: ServiceTimeline(status: status),
          ),
          const SizedBox(height: 22),
          const SectionLabel('Items'),
          if (products.isEmpty)
            Text('Item details are not shown on this public page.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.45))),
          for (final p in products) ...[
            Text('${p['productName'] ?? p['name'] ?? 'Product'}', style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500)),
            if ('${p['model'] ?? p['modelNo'] ?? ''}'.isNotEmpty) ...[
              const SizedBox(height: 2),
              Text('${p['model'] ?? p['modelNo']}', style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.45))),
            ],
            const SizedBox(height: 9),
            for (final it in (p['items'] as List? ?? []).cast<Map>())
              Container(
                width: double.infinity,
                margin: const EdgeInsets.only(bottom: 7),
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
                decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(children: [
                      Expanded(child: Text('${it['serialNumber'] ?? ''}'.isEmpty ? 'Item' : '${it['serialNumber']}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12.5, fontFamily: 'Menlo', fontFamilyFallback: ['monospace'], letterSpacing: 0.3, fontWeight: FontWeight.w500))),
                      const SizedBox(width: 8),
                      ScTag.status('${it['status'] ?? status}', small: true, rma: true),
                    ]),
                    if ('${it['problemDescription'] ?? ''}'.isNotEmpty) ...[
                      const SizedBox(height: 7),
                      Text('${it['problemDescription']}', style: TextStyle(fontSize: 11.5, height: 1.4, color: AppColors.textMuted(0.6))),
                    ],
                  ],
                ),
              ),
            const SizedBox(height: 12),
          ],
          const SizedBox(height: 6),
          const SectionLabel('Request details', padding: EdgeInsets.only(bottom: 6)),
          // The public view is deliberately minimal (no customer, firm contact or
          // problem text), so only rows that have a value are shown.
          FactCard(rows: [
            if ('${firm['name'] ?? ''}'.isNotEmpty) FactRow(k: 'Service provider', v: '${firm['name']}'),
            if ('${r['createdAt'] ?? ''}'.isNotEmpty) FactRow(k: 'Logged', v: formatDate(r['createdAt'])),
            if ('${r['updatedAt'] ?? ''}'.isNotEmpty) FactRow(k: 'Last update', v: formatDate(r['updatedAt'])),
          ]),
        ],
      ),
    );
  }
}
