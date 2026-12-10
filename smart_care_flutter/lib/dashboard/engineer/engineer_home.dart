import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/alerts.dart';
import '../../core/helpers.dart';
import '../../core/offline_queue.dart';
import '../../core/onsite_ticket.dart';
import '../../core/session.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/bottom_nav.dart';
import '../../widgets/polling_host.dart';
import '../shared/alerts_screen.dart';
import '../../widgets/common.dart';
import '../shared/error_retry.dart';
import '../firm/installation_detail_screen.dart';
import '../shared/onsite_detail_screen.dart';
import '../shared/profile_screen.dart';

/// Engineer's app: the "Field Service Console" (CURRENT_ARCHITECTURE.md §3)
/// as a Jobs tab plus Profile, in the design's bottom-nav shell.
/// `GET /api/on-site/requests` is already filtered server-side to this
/// engineer's own assigned tickets (see API_REFERENCE.md `on-site`).
///
/// The design also sketches a Route map and an Alerts tab; neither has a
/// backend in this app yet, so they aren't shown.
class EngineerHome extends StatefulWidget {
  const EngineerHome({super.key});
  @override
  State<EngineerHome> createState() => _EngineerHomeState();
}

class _EngineerHomeState extends State<EngineerHome> {
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _jobs = [];
  List<Map<String, dynamic>> _installations = [];
  int _tab = 0;
  late final OfflineQueue _queue = context.read<OfflineQueue>();
  late int _syncedTick = _queue.syncedTick;

  @override
  void initState() {
    super.initState();
    _queue.addListener(_onQueue);
    _load();
  }

  @override
  void dispose() {
    _queue.removeListener(_onQueue);
    super.dispose();
  }

  /// Offline steps just reached the server: pull the jobs' real statuses.
  void _onQueue() {
    if (_queue.syncedTick != _syncedTick) {
      _syncedTick = _queue.syncedTick;
      _load();
    }
  }

  /// [quiet] is a background refresh: no spinner, and a failure isn't shown.
  Future<void> _load({bool quiet = false}) async {
    if (!quiet) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }
    final session = context.read<AppSession>();
    try {
      // With On-Site Service off the firm has no on-site jobs (an engineer may still have installations).
      if (session.moduleOn('on-site')) {
        final res = await session.api.request('GET', '/api/on-site/requests');
        setState(() => _jobs = normalizeItems(res.data));
      } else if (mounted) {
        setState(() => _jobs = []);
      }
    } catch (e) {
      if (!quiet) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted && !quiet) setState(() => _loading = false);
    }
    // A failure fetching installations shouldn't block the on-site jobs list
    // above, which is core to every engineer.
    try {
      if (session.moduleOn('installation')) {
        final res = await session.api.request('GET', '/api/installation/requests');
        if (mounted) setState(() => _installations = normalizeItems(res.data));
      }
    } catch (_) {}
  }

  Future<void> _openAlert(BuildContext context, AppAlert alert) async {
    Map<String, dynamic>? find() => _jobs.where((j) => recordId(j) == alert.ref).firstOrNull;
    var job = find();
    if (job == null) {
      // A job assigned a moment ago may not be in the list yet.
      await _load(quiet: true);
      job = find();
    }
    if (job == null || !context.mounted) return;
    final opened = job;
    final changed = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => OnsiteDetailScreen(job: opened)));
    if (changed == true) _load();
  }

  @override
  Widget build(BuildContext context) {
    final tabs = [
      NavSpec(
        icon: PhosphorIconsRegular.wrench,
        iconFilled: PhosphorIconsFill.wrench,
        label: 'Jobs',
        screen: _JobsTab(loading: _loading, error: _error, jobs: _jobs, installations: _installations, onRefresh: _load),
      ),
      NavSpec(
        icon: PhosphorIconsRegular.bell,
        iconFilled: PhosphorIconsFill.bell,
        label: 'Alerts',
        badge: context.watch<AlertsStore>().unread > 0 ? '${context.watch<AlertsStore>().unread}' : null,
        screen: AlertsScreen(showBack: false, onOpen: _openAlert),
      ),
      NavSpec(icon: PhosphorIconsRegular.user, iconFilled: PhosphorIconsFill.user, label: 'Profile', screen: const ProfileScreen()),
    ];
    return PollingHost(
      every: const Duration(minutes: 2),
      onTick: () => _load(quiet: true),
      child: NavShell(tabs: tabs, index: _tab, onTap: (i) => setState(() => _tab = i), onAlertArrival: () => _load(quiet: true)),
    );
  }
}

class _JobsTab extends StatefulWidget {
  const _JobsTab({required this.loading, required this.error, required this.jobs, required this.installations, required this.onRefresh});
  final bool loading;
  final String? error;
  final List<Map<String, dynamic>> jobs;
  final List<Map<String, dynamic>> installations;
  final Future<void> Function() onRefresh;

  @override
  State<_JobsTab> createState() => _JobsTabState();
}

class _JobsTabState extends State<_JobsTab> {
  static const _filters = ['All', 'Active', 'Working', 'On hold', 'Closed'];
  final _query = TextEditingController();
  String _filter = 'Active';

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  bool _matchesFilter(Map<String, dynamic> j) {
    final s = '${j['status']}';
    switch (_filter) {
      case 'Active':
        return s != 'closed';
      case 'Working':
        return s == 'work_in_progress';
      case 'On hold':
        return s == 'on_hold' || s == 'awaiting_part';
      case 'Closed':
        return s == 'closed';
      default:
        return true;
    }
  }

  @override
  Widget build(BuildContext context) {
    final session = context.watch<AppSession>();
    final queue = context.watch<OfflineQueue>();
    // Steps taken offline show as already done, so the list matches the job screen.
    final jobs = widget.jobs.map((j) => queue.hasPending(recordId(j)) ? {...j, 'status': queue.effectiveStatus(recordId(j), '${j['status']}')} : j).toList();
    final q = _query.text.trim().toLowerCase();
    final filtered = jobs.where(_matchesFilter).where((j) => q.isEmpty || prettyJson(j).toLowerCase().contains(q)).toList();
    final active = jobs.where((j) => j['status'] != 'closed').length;
    final working = jobs.where((j) => j['status'] == 'work_in_progress').length;
    final onHold = jobs.where((j) => j['status'] == 'on_hold' || j['status'] == 'awaiting_part').length;

    return Scaffold(
      appBar: AppHeader(title: 'My jobs', subtitle: widget.loading && jobs.isEmpty ? (session.user?.name ?? '') : '$active open · ${session.user?.name ?? ''}', showBack: false),
      body: RefreshIndicator(
        onRefresh: widget.onRefresh,
        child: widget.loading
            ? const Center(child: CircularProgressIndicator())
            : widget.error != null
                ? Center(child: ErrorRetry(message: widget.error!, onRetry: widget.onRefresh))
                : ListView(
                    physics: const AlwaysScrollableScrollPhysics(),
                    padding: const EdgeInsets.fromLTRB(18, 2, 18, 24),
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
                      const SizedBox(height: 10),
                      FilterChips(options: _filters, value: _filter, onChanged: (v) => setState(() => _filter = v)),
                      const SizedBox(height: 12),
                      if (filtered.isEmpty)
                        const EmptyState(icon: PhosphorIconsRegular.houseLine, text: 'No jobs match this filter.')
                      else
                        ...filtered.map((j) => Padding(padding: const EdgeInsets.only(bottom: 9), child: _row(context, j))),
                      if (widget.installations.isNotEmpty) ...[
                        const SizedBox(height: 22),
                        const SectionLabel('My installations'),
                        ...widget.installations.map((i) => Padding(padding: const EdgeInsets.only(bottom: 9), child: _installationRow(context, i))),
                      ],
                    ],
                  ),
      ),
    );
  }

  Widget _installationRow(BuildContext context, Map<String, dynamic> inst) {
    final status = '${inst['status'] ?? 'scheduled'}';
    final customer = (inst['customerDetails'] as Map?) ?? const {};
    return ScListRow(
      title: '${customer['name'] ?? ''}',
      sub: '${inst['installationCode'] ?? ''} · ${customer['phone'] ?? ''}',
      tag: ScTag.status(status),
      icon: PhosphorIconsRegular.wrench,
      meta: '${customer['address'] ?? ''}',
      // InstallationDetailScreen refreshes itself after every action but never
      // pops with a result, so just refetch unconditionally on return.
      onTap: () async {
        await Navigator.of(context).push(MaterialPageRoute(builder: (_) => InstallationDetailScreen(installation: inst)));
        widget.onRefresh();
      },
    );
  }

  Widget _row(BuildContext context, Map<String, dynamic> j) {
    final status = '${j['status'] ?? 'open'}';
    final customer = (j['customerDetails'] as Map?) ?? {};
    final priority = status == 'doa';
    return ScListRow(
      title: '${j['ticketId'] ?? 'Job'}',
      monoTitle: true,
      sub: '${customer['name'] ?? '—'} · ${customer['phone'] ?? ''}',
      tag: ScTag.status(status),
      icon: priority ? PhosphorIconsRegular.warningOctagon : PhosphorIconsRegular.mapPin,
      meta: '${customer['address'] ?? ''}',
      flag: priority ? 'DOA' : (isUrgentTicket(j) ? 'Urgent' : null),
      onTap: () async {
        final changed = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => OnsiteDetailScreen(job: j)));
        if (changed == true) widget.onRefresh();
      },
    );
  }
}
