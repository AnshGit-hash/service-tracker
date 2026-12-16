import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/alerts.dart';
import '../../core/helpers.dart';
import '../../core/whatsapp.dart';
import '../shared/whatsapp_sheet.dart';
import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/bottom_nav.dart';
import '../../widgets/polling_host.dart';
import '../shared/alerts_screen.dart';
import '../../widgets/common.dart';
import '../../widgets/scan_screen.dart';
import '../../public/track_screen.dart';
import '../shared/error_retry.dart';
import '../shared/service_timeline.dart';
import 'customer_profile_tab.dart';
import 'new_prerma_screen.dart';
import '../../widgets/pdf_viewer_screen.dart';

/// Customer's app shell: fetches both lists once (mirrors the original
/// single `fetchData()` parallel-fetch) and hands them down to 4 bottom
/// tabs. See API_REFERENCE.md `customer` + `public/service-requests`.
class CustomerHome extends StatefulWidget {
  const CustomerHome({super.key});
  @override
  State<CustomerHome> createState() => _CustomerHomeState();
}

class _CustomerHomeState extends State<CustomerHome> {
  int _tab = 0;
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _requests = [];
  List<Map<String, dynamic>> _preRequests = [];

  @override
  void initState() {
    super.initState();
    _fetch();
  }

  /// [quiet] is a background refresh: no spinner, and a failure isn't shown.
  Future<void> _fetch({bool quiet = false}) async {
    final session = context.read<AppSession>();
    if (!quiet) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }
    try {
      // The signed-in customer's own session, not a public phone lookup —
      // also the only source for rmaSlipUrl/finalChallanUrl, which the
      // public endpoint deliberately omits.
      final results = await Future.wait([
        session.api.request('GET', '/api/customer/service-requests'),
        session.api.request('GET', '/api/customer/pre-service-requests'),
      ]);
      setState(() {
        _requests = normalizeItems(results[0].data);
        _preRequests = normalizeItems(results[1].data);
      });
    } catch (e) {
      if (!quiet) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted && !quiet) setState(() => _loading = false);
    }
  }

  Future<void> _newPreRma(BuildContext context) async {
    final created = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => const NewPreRmaScreen()));
    if (created == true) _fetch();
  }

  /// Tapping an alert opens the repair it's about.
  Future<void> _openAlert(BuildContext context, AppAlert alert) async {
    Map<String, dynamic>? find() => _requests.where((r) => recordId(r) == alert.ref).firstOrNull;
    var rma = find();
    if (rma == null) {
      // A repair logged a moment ago may not be in the list yet.
      await _fetch(quiet: true);
      rma = find();
    }
    if (rma == null || !context.mounted) return;
    final opened = rma;
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => _CustomerRequestDetailScreen(rma: opened)));
  }

  @override
  Widget build(BuildContext context) {
    final unread = context.watch<AlertsStore>().unread;
    final tabs = [
      NavSpec(
        icon: PhosphorIconsRegular.house,
        iconFilled: PhosphorIconsFill.house,
        label: 'Home',
        screen: _CustomerHomeTab(loading: _loading, error: _error, requests: _requests, preRequests: _preRequests, onRefresh: _fetch, onNewPreRma: _newPreRma, onSeeAll: () => setState(() => _tab = 1)),
      ),
      NavSpec(icon: PhosphorIconsRegular.wrench, iconFilled: PhosphorIconsFill.wrench, label: 'My repairs', screen: _CustomerRequestsTab(loading: _loading, requests: _requests, onRefresh: _fetch)),
      NavSpec(icon: PhosphorIconsRegular.qrCode, iconFilled: PhosphorIconsFill.qrCode, label: 'Pre-RMA', screen: _CustomerPreRmaTab(loading: _loading, preRequests: _preRequests, onRefresh: _fetch, onNew: _newPreRma)),
      NavSpec(
        icon: PhosphorIconsRegular.bell,
        iconFilled: PhosphorIconsFill.bell,
        label: 'Alerts',
        badge: unread > 0 ? '$unread' : null,
        screen: AlertsScreen(showBack: false, onOpen: _openAlert),
      ),
      NavSpec(icon: PhosphorIconsRegular.user, iconFilled: PhosphorIconsFill.user, label: 'Profile', screen: const CustomerProfileTab()),
    ];
    return PollingHost(
      every: const Duration(minutes: 3),
      onTick: () => _fetch(quiet: true),
      child: NavShell(tabs: tabs, index: _tab, onTap: (i) => setState(() => _tab = i), onAlertArrival: () => _fetch(quiet: true)),
    );
  }
}

class _CustomerHomeTab extends StatelessWidget {
  const _CustomerHomeTab({required this.loading, required this.error, required this.requests, required this.preRequests, required this.onRefresh, required this.onNewPreRma, required this.onSeeAll});
  final bool loading;
  final String? error;
  final List<Map<String, dynamic>> requests;
  final List<Map<String, dynamic>> preRequests;
  final Future<void> Function() onRefresh;
  final Future<void> Function(BuildContext) onNewPreRma;
  final VoidCallback onSeeAll;

  static const _homeRows = 5;

  @override
  Widget build(BuildContext context) {
    final session = context.watch<AppSession>();
    final user = session.user!;
    final active = requests.where((r) => '${r['status']}' != 'closed').toList();
    final lead = active.isNotEmpty ? active.first : null;

    return Scaffold(
      appBar: AppHeader(
        title: 'Hello, ${user.name.split(' ').first}',
        subtitle: user.firmName ?? 'Your service history',
        showBack: false,
      ),
      body: RefreshIndicator(
        onRefresh: onRefresh,
        child: loading
            ? const Center(child: CircularProgressIndicator())
            : error != null
                ? Center(child: ErrorRetry(message: error!, onRetry: onRefresh))
                : ListView(
                    padding: const EdgeInsets.fromLTRB(18, 2, 18, 24),
                    children: [
                      if (lead != null) _ActiveRepairCard(rma: lead) else const EmptyState(icon: PhosphorIconsRegular.checkCircle, text: 'No active repairs right now.'),
                      const SizedBox(height: 14),
                      Row(children: [
                        QuickAction(icon: PhosphorIconsRegular.scan, label: 'Track a code', filled: true, onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const TrackScreen()))),
                        const SizedBox(width: 8),
                        QuickAction(icon: PhosphorIconsRegular.notePencil, label: 'New pre-RMA', filled: true, onTap: () => onNewPreRma(context)),
                        if (lead != null) ...[
                          const SizedBox(width: 8),
                          QuickAction(
                            icon: PhosphorIconsRegular.chatCircleDots,
                            label: 'WhatsApp update',
                            filled: true,
                            onTap: () => showWhatsAppSheet(context, title: 'Share this repair', message: rmaStatusMessage(lead, forwarding: true, trackUrl: context.read<AppSession>().trackUrl)),
                          ),
                        ],
                      ]),
                      if (preRequests.isNotEmpty) ...[
                        const SizedBox(height: 22),
                        const SectionLabel('Pending check-ins'),
                        ...preRequests.take(3).map((p) => _PreRmaMiniCard(p: p)),
                      ],
                      const SizedBox(height: 22),
                      SectionLabel(active.length > _homeRows ? 'In progress · ${active.length}' : 'In progress'),
                      if (active.isEmpty)
                        const EmptyState(icon: PhosphorIconsRegular.tray, text: 'Nothing in progress.')
                      else ...[
                        for (final r in active.take(_homeRows)) ...[_RequestRow(r: r, compact: true), const SizedBox(height: 8)],
                        if (active.length > _homeRows || requests.length > active.length) ...[
                          const SizedBox(height: 4),
                          ScButton(label: 'View all ${requests.length} repairs', kind: ScButtonKind.secondary, expand: true, onTap: onSeeAll),
                        ],
                      ],
                    ],
                  ),
      ),
    );
  }
}

class _CustomerRequestsTab extends StatefulWidget {
  const _CustomerRequestsTab({required this.loading, required this.requests, required this.onRefresh});
  final bool loading;
  final List<Map<String, dynamic>> requests;
  final Future<void> Function() onRefresh;
  @override
  State<_CustomerRequestsTab> createState() => _CustomerRequestsTabState();
}

class _CustomerRequestsTabState extends State<_CustomerRequestsTab> {
  static const _filters = ['All', 'In progress', 'Ready', 'Delivered'];
  final _query = TextEditingController();
  String _filter = 'All';

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  bool _matches(Map<String, dynamic> r) {
    final s = '${r['status']}';
    switch (_filter) {
      case 'In progress':
        return s == 'in_for_service' || s == 'gone_for_service' || s == 'in_house_repair';
      case 'Ready':
        return s == 'back_from_service';
      case 'Delivered':
        return s == 'closed';
      default:
        return true;
    }
  }

  @override
  Widget build(BuildContext context) {
    final q = _query.text.trim().toLowerCase();
    final filtered = widget.requests.where(_matches).where((r) => q.isEmpty || prettyJson(r).toLowerCase().contains(q)).toList();
    return Scaffold(
      appBar: AppHeader(title: 'My repairs', subtitle: '${widget.requests.length} ${widget.requests.length == 1 ? 'repair' : 'repairs'}', showBack: false),
      floatingActionButton: FloatingActionButton(
        onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const TrackScreen())),
        child: const Icon(PhosphorIconsRegular.scan),
      ),
      body: Padding(
        padding: const EdgeInsets.fromLTRB(14, 2, 14, 0),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ScSearchBar(
              controller: _query,
              hint: 'RMA code, product, serial',
              onScan: () async {
                final v = await scanCode(context);
                if (v != null && mounted) setState(() => _query.text = v);
              },
              onChanged: (_) => setState(() {}),
            ),
            const SizedBox(height: 10),
            FilterChips(options: _filters, value: _filter, onChanged: (v) => setState(() => _filter = v)),
            const SizedBox(height: 12),
            Expanded(
              child: widget.loading
                  ? const Center(child: CircularProgressIndicator())
                  : RefreshIndicator(
                      onRefresh: widget.onRefresh,
                      child: filtered.isEmpty
                          ? ListView(children: [EmptyState(icon: PhosphorIconsRegular.tray, text: widget.requests.isEmpty ? 'No repairs yet.' : 'No repairs match this filter.')])
                          : ListView.separated(
                              padding: const EdgeInsets.only(bottom: 90),
                              itemCount: filtered.length,
                              separatorBuilder: (_, _) => const SizedBox(height: 9),
                              itemBuilder: (context, i) => _RequestRow(r: filtered[i]),
                            ),
                    ),
            ),
          ],
        ),
      ),
    );
  }
}

class _CustomerPreRmaTab extends StatelessWidget {
  const _CustomerPreRmaTab({required this.loading, required this.preRequests, required this.onRefresh, required this.onNew});
  final bool loading;
  final List<Map<String, dynamic>> preRequests;
  final Future<void> Function() onRefresh;
  final Future<void> Function(BuildContext) onNew;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: const AppHeader(title: 'Pre-RMA', subtitle: 'Raise a code before you visit the shop', showBack: false),
      floatingActionButton: FloatingActionButton(onPressed: () => onNew(context), child: const Icon(PhosphorIconsRegular.plus)),
      body: loading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: onRefresh,
              child: preRequests.isEmpty
                  ? ListView(children: const [EmptyState(icon: PhosphorIconsRegular.qrCode, text: 'No pre-RMAs raised yet.')])
                  : ListView.separated(
                      padding: const EdgeInsets.fromLTRB(14, 2, 14, 90),
                      itemCount: preRequests.length,
                      separatorBuilder: (_, _) => const SizedBox(height: 9),
                      itemBuilder: (context, i) => _PreRmaMiniCard(p: preRequests[i], expanded: true),
                    ),
            ),
    );
  }
}

class _ActiveRepairCard extends StatelessWidget {
  const _ActiveRepairCard({required this.rma});
  final Map<String, dynamic> rma;

  static const _flow = ['in_for_service', 'gone_for_service', 'in_house_repair', 'back_from_service', 'closed'];

  @override
  Widget build(BuildContext context) {
    final status = '${rma['status'] ?? 'in_for_service'}';
    final products = (rma['servicedProducts'] as List? ?? []).cast<Map>();
    final itemCount = products.fold<int>(0, (a, p) => a + ((p['items'] as List?)?.length ?? 0));
    final idx = _flow.indexOf(status);
    final pct = idx < 0 ? 0.0 : (idx + 1) / _flow.length;
    return InkWell(
      borderRadius: BorderRadius.circular(14),
      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => _CustomerRequestDetailScreen(rma: rma))),
      child: Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: AppColors.accent700),
          gradient: const LinearGradient(begin: Alignment(-0.6, -1), end: Alignment(0.6, 1), colors: [AppColors.accent900, AppColors.surface], stops: [0, 0.7]),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(children: [
              const Text('ACTIVE REPAIR', style: TextStyle(fontSize: 10, letterSpacing: 1.2, color: AppColors.accent400)),
              const Spacer(),
              Text('${rma['rmaCode'] ?? ''}', style: const TextStyle(fontSize: 12, fontFamily: 'Menlo', fontFamilyFallback: ['monospace'], letterSpacing: 0.5)),
            ]),
            const SizedBox(height: 12),
            Text(statusLabel(status, rma: true), style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w500, letterSpacing: -0.4)),
            const SizedBox(height: 16),
            ClipRRect(
              borderRadius: BorderRadius.circular(3),
              child: LinearProgressIndicator(value: pct, minHeight: 4, backgroundColor: AppColors.text.withValues(alpha: 0.12), color: AppColors.accent),
            ),
            const SizedBox(height: 9),
            Row(children: [
              Icon(PhosphorIconsRegular.clock, size: 13, color: AppColors.textMuted(0.45)),
              const SizedBox(width: 6),
              Text(formatDate(rma['createdAt']), style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.45))),
              const Spacer(),
              Text('$itemCount ${itemCount == 1 ? 'item' : 'items'}', style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.45))),
            ]),
          ],
        ),
      ),
    );
  }
}

class _PreRmaMiniCard extends StatelessWidget {
  const _PreRmaMiniCard({required this.p, this.expanded = false});
  final Map<String, dynamic> p;
  final bool expanded;

  @override
  Widget build(BuildContext context) {
    final created = DateTime.tryParse('${p['createdAt']}');
    String expiry = '—';
    if (created != null) {
      final remaining = created.add(const Duration(days: 5)).difference(DateTime.now());
      expiry = remaining.isNegative ? 'Expired' : 'Expires in ${remaining.inDays + 1} day${remaining.inDays == 0 ? '' : 's'}';
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: 9),
      child: Container(
        padding: const EdgeInsets.all(13),
        decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(children: [
              Expanded(child: Text('${p['preRmaCode'] ?? ''}', style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w500, fontFamily: 'Menlo', fontFamilyFallback: ['monospace']))),
              ScTag(expiry, bg: expiry == 'Expired' ? AppColors.dangerGround : AppColors.neutral900, fg: expiry == 'Expired' ? AppColors.dangerText : AppColors.textMuted(0.55), small: true),
            ]),
            const SizedBox(height: 5),
            Text('${p['firmName'] ?? ''}', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.55))),
            if (expanded) ...[
              const SizedBox(height: 6),
              Text('${p['firstProduct'] ?? ''}${(p['productCount'] ?? 1) > 1 ? ' + ${(p['productCount'] as num).toInt() - 1} more' : ''}', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.45))),
              const SizedBox(height: 4),
              Text(formatDate(p['createdAt']), style: TextStyle(fontSize: 10.5, color: AppColors.textMuted(0.4))),
            ],
          ],
        ),
      ),
    );
  }
}

class _RequestRow extends StatelessWidget {
  const _RequestRow({required this.r, this.compact = false});
  final Map<String, dynamic> r;

  /// Home's slim variant: code, product and status only.
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final status = '${r['status'] ?? 'in_for_service'}';
    final products = (r['servicedProducts'] as List? ?? []).cast<Map>();
    final firstProduct = products.isNotEmpty ? '${products.first['productName'] ?? products.first['name'] ?? ''}' : '';
    final more = products.length > 1 ? ' + ${products.length - 1} more' : '';
    final items = products.fold<int>(0, (a, p) => a + ((p['items'] as List?)?.length ?? 0));
    void open() => Navigator.of(context).push(MaterialPageRoute(builder: (_) => _CustomerRequestDetailScreen(rma: r)));

    if (compact) {
      return Material(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(AppRadius.md),
        child: InkWell(
          onTap: open,
          borderRadius: BorderRadius.circular(AppRadius.md),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 12),
            decoration: BoxDecoration(borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
            child: Row(children: [
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('${r['rmaCode'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 14, fontFamily: 'Menlo', fontFamilyFallback: ['monospace'], fontWeight: FontWeight.w500, letterSpacing: 0.2)),
                  const SizedBox(height: 3),
                  Text('$firstProduct$more', maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5))),
                ]),
              ),
              const SizedBox(width: 8),
              ScTag.status(status, rma: true),
            ]),
          ),
        ),
      );
    }
    return ScListRow(
      title: '${r['rmaCode'] ?? ''}',
      sub: '$firstProduct$more',
      tag: ScTag.status(status, rma: true),
      icon: PhosphorIconsRegular.clock,
      meta: '${formatDate(r['createdAt'])}${items > 0 ? ' · $items ${items == 1 ? 'item' : 'items'}' : ''}',
      monoTitle: true,
      onTap: open,
    );
  }
}

/// Customer role has no equivalent detail screen in the original app
/// (everything shown inline on the card) — this is a small, real addition:
/// a proper detail view instead of relying on truncated card text.
class _CustomerRequestDetailScreen extends StatelessWidget {
  const _CustomerRequestDetailScreen({required this.rma});
  final Map<String, dynamic> rma;

  /// The PDFs this request has: the RMA slip and, once something has been closed, the delivery challan.
  List<({String label, String title, String url})> _documentLinks(Map<String, dynamic> r) => [
        (label: 'RMA slip', title: 'RMA slip', url: '${r['rmaSlipUrl'] ?? ''}'),
        (label: 'Delivery challan', title: 'Delivery challan', url: '${r['finalChallanUrl'] ?? ''}'),
      ].where((l) => l.url.isNotEmpty && l.url != 'null').toList();

  Widget _documentButtons(BuildContext context, Map<String, dynamic> r) {
    final links = _documentLinks(r);
    if (links.isEmpty) return const SizedBox.shrink();
    return Row(
      children: [
        for (var i = 0; i < links.length; i++) ...[
          if (i > 0) const SizedBox(width: 9),
          Expanded(child: ScButton(label: links[i].label, icon: PhosphorIconsRegular.filePdf, kind: ScButtonKind.secondary, expand: true, onTap: () => openDocument(context, links[i].url, title: links[i].title))),
        ],
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final status = '${rma['status'] ?? 'in_for_service'}';
    final products = (rma['servicedProducts'] as List? ?? []).cast<Map>();
    final itemCount = products.fold<int>(0, (a, p) => a + ((p['items'] as List?)?.length ?? 0));
    final requester = rma['requesterInfo'] as Map? ?? {};
    final firm = rma['firmInfo'] as Map? ?? {};
    return Scaffold(
      appBar: AppHeader(
        actions: [
          ScIconButton(
            icon: PhosphorIconsRegular.chatCircleDots,
            onTap: () => showWhatsAppSheet(context, title: 'Share this repair', message: rmaStatusMessage(rma, forwarding: true, trackUrl: context.read<AppSession>().trackUrl)),
          ),
        ],
        title: '${rma['rmaCode'] ?? ''}',
        subtitle: [if ('${firm['name'] ?? ''}'.isNotEmpty) '${firm['name']}', formatDate(rma['createdAt'])].join(' · ')),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 2, 18, 24),
        children: [
          Row(children: [
            ScTag.status(status, rma: true),
            const SizedBox(width: 9),
            Text('$itemCount ${itemCount == 1 ? 'item' : 'items'}', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.45))),
          ]),
          const SizedBox(height: 18),
          Container(
            padding: const EdgeInsets.fromLTRB(14, 16, 14, 14),
            decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(10), border: Border.all(color: AppColors.neutral800)),
            child: ServiceTimeline(status: status),
          ),
          const SizedBox(height: 14),
          _documentButtons(context, rma),
          const SizedBox(height: 22),
          const SectionLabel('Items'),
          ...products.map((p) {
            final items = (p['items'] as List? ?? []).cast<Map>();
            return Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('${p['productName'] ?? p['name'] ?? ''}', style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500)),
                  const SizedBox(height: 2),
                  Text('${p['model'] ?? p['modelNo'] ?? ''}', style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.45))),
                  const SizedBox(height: 9),
                  ...items.map((it) => Container(
                        width: double.infinity,
                        margin: const EdgeInsets.only(bottom: 7),
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
                        decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(children: [
                              Expanded(child: Text('${it['serialNumber'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12.5, fontFamily: 'Menlo', fontFamilyFallback: ['monospace'], letterSpacing: 0.3, fontWeight: FontWeight.w500))),
                              const SizedBox(width: 8),
                              ScTag.status('${it['status'] ?? status}', small: true, rma: true),
                            ]),
                            if ('${it['problemDescription'] ?? ''}'.isNotEmpty) ...[
                              const SizedBox(height: 7),
                              Text('${it['problemDescription']}', style: TextStyle(fontSize: 11.5, height: 1.4, color: AppColors.textMuted(0.6))),
                            ],
                          ],
                        ),
                      )),
                ],
              ),
            );
          }),
          const SizedBox(height: 14),
          const SectionLabel('Request details', padding: EdgeInsets.only(bottom: 6)),
          FactCard(rows: [
            if ('${firm['name'] ?? ''}'.isNotEmpty) FactRow(k: 'Service provider', v: '${firm['name']}'),
            if ('${firm['phone'] ?? ''}'.isNotEmpty) FactRow(k: 'Provider phone', v: '${firm['phone']}'),
            if ('${firm['address'] ?? ''}'.isNotEmpty) FactRow(k: 'Address', v: '${firm['address']}'),
            FactRow(k: 'Requester', v: '${requester['name'] ?? '—'}'),
            FactRow(k: 'Phone', v: '${requester['phone'] ?? '—'}'),
            FactRow(k: 'Logged', v: formatDate(rma['createdAt'])),
            FactRow(k: 'Last update', v: formatDate(rma['updatedAt'])),
          ]),
        ],
      ),
    );
  }
}
