import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/helpers.dart';
import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../shared/error_retry.dart';
import '../shared/service_timeline.dart';
import 'customer_profile_tab.dart';
import 'new_prerma_screen.dart';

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

  Future<void> _fetch() async {
    final session = context.read<AppSession>();
    final phone = session.user?.phone;
    if (phone == null || phone.isEmpty) {
      setState(() {
        _loading = false;
        _error = 'No phone number on file for this account.';
      });
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final results = await Future.wait([
        session.api.request('GET', '/api/public/service-requests', query: {'phone': phone}),
        session.api.request('GET', '/api/customer/pre-service-requests'),
      ]);
      setState(() {
        _requests = normalizeItems(results[0].data);
        _preRequests = normalizeItems(results[1].data);
      });
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final session = context.watch<AppSession>();
    final tabs = [
      _CustomerHomeTab(loading: _loading, error: _error, requests: _requests, preRequests: _preRequests, onRefresh: _fetch),
      _CustomerRequestsTab(loading: _loading, requests: _requests, onRefresh: _fetch),
      _CustomerPreRmaTab(loading: _loading, preRequests: _preRequests, onRefresh: _fetch),
      const CustomerProfileTab(),
    ];
    const navItems = [
      (PhosphorIconsRegular.house, PhosphorIconsFill.house, 'Home'),
      (PhosphorIconsRegular.clipboardText, PhosphorIconsFill.clipboardText, 'My repairs'),
      (PhosphorIconsRegular.qrCode, PhosphorIconsFill.qrCode, 'Pre-RMA'),
      (PhosphorIconsRegular.userCircle, PhosphorIconsFill.userCircle, 'Profile'),
    ];

    return Scaffold(
      body: SafeArea(
        top: false,
        child: Column(
          children: [
            Expanded(child: IndexedStack(index: _tab, children: tabs)),
            Container(
              decoration: const BoxDecoration(color: AppColors.bg, border: Border(top: BorderSide(color: AppColors.divider, width: 1))),
              padding: const EdgeInsets.symmetric(vertical: 8),
              child: Row(
                children: List.generate(navItems.length, (i) {
                  final (icon, iconFilled, label) = navItems[i];
                  final active = i == _tab;
                  return Expanded(
                    child: Material(
                      color: Colors.transparent,
                      child: InkWell(
                        onTap: () => setState(() => _tab = i),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(vertical: 4),
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(active ? iconFilled : icon, size: 22, color: active ? AppColors.accent : AppColors.textMuted(0.5)),
                              const SizedBox(height: 4),
                              Text(label, style: TextStyle(fontSize: 10, fontWeight: FontWeight.w500, color: active ? AppColors.accent : AppColors.textMuted(0.5))),
                            ],
                          ),
                        ),
                      ),
                    ),
                  );
                }),
              ),
            ),
          ],
        ),
      ),
      floatingActionButton: session.signedIn && _tab != 3
          ? FloatingActionButton(
              backgroundColor: AppColors.accent,
              foregroundColor: Colors.white,
              onPressed: () async {
                final created = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => const NewPreRmaScreen()));
                if (created == true) _fetch();
              },
              child: const Icon(PhosphorIconsRegular.plus),
            )
          : null,
    );
  }
}

class _CustomerHomeTab extends StatelessWidget {
  const _CustomerHomeTab({required this.loading, required this.error, required this.requests, required this.preRequests, required this.onRefresh});
  final bool loading;
  final String? error;
  final List<Map<String, dynamic>> requests;
  final List<Map<String, dynamic>> preRequests;
  final Future<void> Function() onRefresh;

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
        actions: [ScIconButton(icon: PhosphorIconsRegular.userCircle, onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const CustomerProfileTab(showBack: true))))],
      ),
      body: RefreshIndicator(
        onRefresh: onRefresh,
        child: loading
            ? const Center(child: CircularProgressIndicator())
            : error != null
                ? Center(child: ErrorRetry(message: error!, onRetry: onRefresh))
                : ListView(
                    padding: const EdgeInsets.fromLTRB(18, 4, 18, 90),
                    children: [
                      if (lead != null) _ActiveRepairCard(rma: lead) else const EmptyState(icon: PhosphorIconsRegular.checkCircle, text: 'No active repairs right now.'),
                      if (preRequests.isNotEmpty) ...[
                        const SizedBox(height: 22),
                        const SectionLabel('Pending check-ins'),
                        ...preRequests.take(3).map((p) => _PreRmaMiniCard(p: p)),
                      ],
                      const SizedBox(height: 22),
                      const SectionLabel('In progress'),
                      if (active.isEmpty)
                        const EmptyState(icon: PhosphorIconsRegular.tray, text: 'Nothing in progress.')
                      else
                        ...active.map((r) => _RequestRow(r: r)),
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
  final _query = TextEditingController();

  @override
  Widget build(BuildContext context) {
    final q = _query.text.trim().toLowerCase();
    final filtered = q.isEmpty ? widget.requests : widget.requests.where((r) => prettyJson(r).toLowerCase().contains(q)).toList();
    return Scaffold(
      appBar: const AppHeader(title: 'My repairs', showBack: false),
      body: Padding(
        padding: const EdgeInsets.fromLTRB(14, 2, 14, 0),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: ScSearchBar(controller: _query, hint: 'RMA code, product, serial', onChanged: (_) => setState(() {})),
            ),
            Expanded(
              child: widget.loading
                  ? const Center(child: CircularProgressIndicator())
                  : RefreshIndicator(
                      onRefresh: widget.onRefresh,
                      child: filtered.isEmpty
                          ? ListView(children: const [EmptyState(icon: PhosphorIconsRegular.tray, text: 'No repairs yet.')])
                          : ListView.separated(
                              padding: const EdgeInsets.only(bottom: 24),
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
  const _CustomerPreRmaTab({required this.loading, required this.preRequests, required this.onRefresh});
  final bool loading;
  final List<Map<String, dynamic>> preRequests;
  final Future<void> Function() onRefresh;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: const AppHeader(title: 'Pre-RMA requests', subtitle: 'Raise a code before you visit the shop', showBack: false),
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

  @override
  Widget build(BuildContext context) {
    final status = '${rma['status'] ?? 'in_for_service'}';
    final products = (rma['servicedProducts'] as List? ?? []).cast<Map>();
    final itemCount = products.fold<int>(0, (a, p) => a + ((p['items'] as List?)?.length ?? 0));
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: AppColors.accent700),
        gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [AppColors.accent900, AppColors.surface]),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Text('ACTIVE REPAIR', style: TextStyle(fontSize: 10, letterSpacing: 1.2, color: AppColors.accent400, fontWeight: FontWeight.w600)),
            const Spacer(),
            Text('$itemCount item${itemCount == 1 ? '' : 's'}', style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.5))),
          ]),
          const SizedBox(height: 10),
          Text('${rma['rmaCode'] ?? ''}', style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w500, letterSpacing: -0.3)),
          const SizedBox(height: 8),
          ScTag.status(status),
          const SizedBox(height: 14),
          ServiceTimeline(status: status),
        ],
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
              Expanded(child: Text('${p['preRmaCode'] ?? ''}', style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w500, fontFamily: 'monospace'))),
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
  const _RequestRow({required this.r});
  final Map<String, dynamic> r;

  @override
  Widget build(BuildContext context) {
    final status = '${r['status'] ?? 'in_for_service'}';
    final products = (r['servicedProducts'] as List? ?? []).cast<Map>();
    final firstProduct = products.isNotEmpty ? '${products.first['productName'] ?? products.first['name'] ?? ''}' : '';
    final more = products.length > 1 ? ' + ${products.length - 1} more' : '';
    return ScListRow(
      title: '${r['rmaCode'] ?? ''}',
      sub: '$firstProduct$more',
      tag: ScTag.status(status),
      icon: PhosphorIconsRegular.clock,
      meta: formatDate(r['createdAt']),
      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => _CustomerRequestDetailScreen(rma: r))),
    );
  }
}

/// Customer role has no equivalent detail screen in the original app
/// (everything shown inline on the card) — this is a small, real addition:
/// a proper detail view instead of relying on truncated card text.
class _CustomerRequestDetailScreen extends StatelessWidget {
  const _CustomerRequestDetailScreen({required this.rma});
  final Map<String, dynamic> rma;

  @override
  Widget build(BuildContext context) {
    final status = '${rma['status'] ?? 'in_for_service'}';
    final products = (rma['servicedProducts'] as List? ?? []).cast<Map>();
    final requester = rma['requesterInfo'] as Map? ?? {};
    final firm = rma['firmInfo'] as Map? ?? {};
    return Scaffold(
      appBar: AppHeader(title: '${rma['rmaCode'] ?? ''}', subtitle: '${firm['name'] ?? ''}'),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
        children: [
          ScTag.status(status),
          const SizedBox(height: 18),
          ServiceTimeline(status: status),
          const SizedBox(height: 22),
          const SectionLabel('Items'),
          ...products.map((p) {
            final items = (p['items'] as List? ?? []).cast<Map>();
            return Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('${p['productName'] ?? p['name'] ?? ''} · ${p['model'] ?? p['modelNo'] ?? ''}', style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w500)),
                    ...items.map((it) => Padding(
                          padding: const EdgeInsets.only(top: 8),
                          child: Row(children: [
                            Text('${it['serialNumber'] ?? ''}', style: const TextStyle(fontSize: 12, fontFamily: 'monospace')),
                            const Spacer(),
                            ScTag.status('${it['status'] ?? status}', small: true),
                          ]),
                        )),
                  ],
                ),
              ),
            );
          }),
          const SizedBox(height: 18),
          FactCard(rows: [
            FactRow(k: 'Requester', v: '${requester['name'] ?? '—'}'),
            FactRow(k: 'Phone', v: '${requester['phone'] ?? '—'}'),
            FactRow(k: 'Logged', v: formatDate(rma['createdAt'])),
          ]),
        ],
      ),
    );
  }
}
