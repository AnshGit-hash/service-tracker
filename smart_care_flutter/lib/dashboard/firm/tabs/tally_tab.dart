import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../../../widgets/scan_screen.dart';
import '../firm_data.dart';

/// Search-only Tally-imported billing/voucher lookup — see
/// API_REFERENCE.md `GET /api/tally/billing-data`. Requires ≥3 characters
/// and the firm to have `accessibleTallyCollections` configured by a
/// master admin, otherwise the search 403s (surfaced as an error state).
class TallyTab extends StatefulWidget {
  const TallyTab({super.key});
  @override
  State<TallyTab> createState() => _TallyTabState();
}

class _TallyTabState extends State<TallyTab> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true;
  final _query = TextEditingController();
  bool _loading = false;
  String? _error;
  List<Map<String, dynamic>> _results = [];

  Future<void> _search() async {
    final q = _query.text.trim();
    if (q.length < 3) {
      setState(() => _error = 'Type at least 3 characters.');
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    final d = context.read<FirmData>();
    try {
      final res = await d.session.api.request('GET', '/api/tally/billing-data', query: {'q': q});
      setState(() => _results = normalizeItems(res.data));
    } catch (e) {
      setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    return Scaffold(
      appBar: const AppHeader(title: 'Tally billing search'),
      body: Padding(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 0),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ScSearchBar(
              controller: _query,
              hint: 'Serial, party, voucher no.',
              onScan: () async {
                final v = await scanCode(context, title: 'Scan a serial number');
                if (v == null || !mounted) return;
                _query.text = v;
                _search();
              },
              onChanged: (v) {},
            ),
            const SizedBox(height: 10),
            ScButton(label: _loading ? 'Searching…' : 'Search', expand: true, onTap: _loading ? null : _search),
            const SizedBox(height: 12),
            Expanded(
              child: _error != null
                  ? Center(child: Text(_error!, style: const TextStyle(fontSize: 12, color: AppColors.dangerText)))
                  : _results.isEmpty
                      ? const EmptyState(icon: PhosphorIconsRegular.receipt, text: 'Search Tally billing records by serial, party, or voucher number.')
                      : ListView.separated(
                          padding: const EdgeInsets.only(bottom: 24),
                          itemCount: _results.length,
                          separatorBuilder: (_, _) => const SizedBox(height: 9),
                          itemBuilder: (context, i) {
                            final r = _results[i];
                            return ScListRow(
                              title: '${r['voucher_number'] ?? ''}',
                              monoTitle: true,
                              sub: '${r['party_name'] ?? ''}',
                              tag: const SizedBox.shrink(),
                              icon: PhosphorIconsRegular.receipt,
                              meta: formatDate(r['date']),
                            );
                          },
                        ),
            ),
          ],
        ),
      ),
    );
  }
}
