import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/helpers.dart';
import '../../core/session.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../shared/edit_profile_sheet.dart';
import '../shared/error_retry.dart';
import '../shared/onsite_detail_screen.dart';

/// Engineer's single-screen "Field Service Console" — no tabs, matching
/// the original (CURRENT_ARCHITECTURE.md §3). `GET /api/on-site/requests`
/// is already filtered server-side to this engineer's own assigned
/// tickets (see API_REFERENCE.md `on-site`).
class EngineerHome extends StatefulWidget {
  const EngineerHome({super.key});
  @override
  State<EngineerHome> createState() => _EngineerHomeState();
}

class _EngineerHomeState extends State<EngineerHome> {
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _jobs = [];
  final _query = TextEditingController();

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
    final session = context.read<AppSession>();
    try {
      final res = await session.api.request('GET', '/api/on-site/requests');
      setState(() => _jobs = normalizeItems(res.data));
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final session = context.watch<AppSession>();
    final q = _query.text.trim().toLowerCase();
    final filtered = q.isEmpty ? _jobs : _jobs.where((j) => prettyJson(j).toLowerCase().contains(q)).toList();
    final active = _jobs.where((j) => j['status'] != 'closed').length;
    final working = _jobs.where((j) => j['status'] == 'work_in_progress').length;
    final onHold = _jobs.where((j) => j['status'] == 'on_hold').length;

    return Scaffold(
      appBar: AppHeader(
        title: 'My jobs',
        subtitle: '$active open · ${session.user?.name ?? ''}',
        showBack: false,
        actions: [
          ScIconButton(icon: PhosphorIconsRegular.userCircle, onTap: () => showEditProfileSheet(context, session)),
          ScIconButton(icon: PhosphorIconsRegular.signOut, onTap: session.logout),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: _loading
            ? const Center(child: CircularProgressIndicator())
            : _error != null
                ? Center(child: ErrorRetry(message: _error!, onRetry: _load))
                : ListView(
                    padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
                    children: [
                      Row(children: [
                        Expanded(child: KpiTile(label: 'Active', value: '$active', sub: 'open tickets')),
                        const SizedBox(width: 9),
                        Expanded(child: KpiTile(label: 'Working', value: '$working', sub: 'in progress')),
                        const SizedBox(width: 9),
                        Expanded(child: KpiTile(label: 'On hold', value: '$onHold', sub: 'paused')),
                      ]),
                      const SizedBox(height: 16),
                      ScSearchBar(controller: _query, hint: 'Ticket, customer, address', onChanged: (_) => setState(() {})),
                      const SizedBox(height: 14),
                      if (filtered.isEmpty)
                        const EmptyState(icon: PhosphorIconsRegular.houseLine, text: 'No jobs match this filter.')
                      else
                        ...filtered.map((j) => Padding(padding: const EdgeInsets.only(bottom: 9), child: _row(context, j))),
                    ],
                  ),
      ),
    );
  }

  Widget _row(BuildContext context, Map<String, dynamic> j) {
    final status = '${j['status'] ?? 'open'}';
    final customer = (j['customerDetails'] as Map?) ?? {};
    final priority = j['escalatedToRma'] != null;
    return ScListRow(
      title: '${j['ticketId'] ?? 'Job'}',
      sub: '${customer['name'] ?? '—'} · ${customer['phone'] ?? ''}',
      tag: ScTag.status(status),
      icon: priority ? PhosphorIconsRegular.warningOctagon : PhosphorIconsRegular.clock,
      meta: '${customer['address'] ?? ''}',
      onTap: () async {
        final changed = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => OnsiteDetailScreen(job: j)));
        if (changed == true) _load();
      },
    );
  }
}
