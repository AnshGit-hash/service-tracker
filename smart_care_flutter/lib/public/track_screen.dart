import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/api_client.dart';
import '../core/helpers.dart';
import '../core/session.dart';
import '../dashboard/shared/service_timeline.dart';
import '../theme/app_theme.dart';
import '../theme/ph_icons.dart';
import '../widgets/common.dart';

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
      final res = await api.request('GET', '/api/public/service-requests/${Uri.encodeComponent(code)}');
      setState(() => _result = Map<String, dynamic>.from(res.data as Map));
    } catch (e) {
      setState(() => _error = e is ApiException && e.statusCode == 404 ? 'No repair found with that RMA code.' : e.toString());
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
            Container(
              height: 46,
              padding: const EdgeInsets.symmetric(horizontal: 13),
              decoration: BoxDecoration(color: AppColors.surface, border: Border.all(color: AppColors.divider), borderRadius: BorderRadius.circular(AppRadius.md)),
              alignment: Alignment.centerLeft,
              child: TextField(
                controller: _code,
                textCapitalization: TextCapitalization.characters,
                style: const TextStyle(fontSize: 15, fontFamily: 'monospace', letterSpacing: 0.4, color: AppColors.text),
                decoration: InputDecoration(isDense: true, border: InputBorder.none, hintText: 'e.g. RMA-2026-0001', hintStyle: TextStyle(color: AppColors.textMuted(0.4))),
                onSubmitted: (_) => _run(),
              ),
            ),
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
    final requester = r['requesterInfo'] as Map? ?? {};
    final products = (r['servicedProducts'] as List? ?? []).cast<Map>();
    final status = '${r['status'] ?? 'in_for_service'}';
    return SingleChildScrollView(
      padding: const EdgeInsets.only(top: 20),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Expanded(child: Text('${r['rmaCode'] ?? ''}', style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w500))),
            ScTag.status(status),
          ]),
          const SizedBox(height: 4),
          Text('${firm['name'] ?? ''}', style: TextStyle(fontSize: 12.5, color: AppColors.textMuted(0.55))),
          const SizedBox(height: 18),
          ServiceTimeline(status: status),
          const SizedBox(height: 22),
          const SectionLabel('Items'),
          ...products.map((p) => Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
                  child: Text('${p['productName'] ?? p['name'] ?? 'Product'} · ${p['model'] ?? p['modelNo'] ?? ''}', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500)),
                ),
              )),
          const SizedBox(height: 18),
          FactCard(rows: [
            FactRow(k: 'Requester', v: '${requester['name'] ?? '—'}'),
            FactRow(k: 'Logged', v: formatDate(r['createdAt'])),
            FactRow(k: 'Last update', v: formatDate(r['updatedAt'])),
          ]),
        ],
      ),
    );
  }
}
