import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/helpers.dart';
import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/dynamic_form_sheet.dart';
import '../shared/edit_profile_sheet.dart';

const _kServiceCenterStatuses = ['accepted', 'in_repair', 'repaired', 'unrepairable', 'ready_to_dispatch'];

/// Service-centre dashboard: Accept Product (find by serial) and Accepted
/// Products (this centre's own accepted items, with a short, separate
/// status vocabulary from the RMA-level enum — see
/// CURRENT_ARCHITECTURE.md §3 / API_REFERENCE.md `service-center`).
class ServiceCenterHome extends StatefulWidget {
  const ServiceCenterHome({super.key});
  @override
  State<ServiceCenterHome> createState() => _ServiceCenterHomeState();
}

class _ServiceCenterHomeState extends State<ServiceCenterHome> with SingleTickerProviderStateMixin {
  late final _tabs = TabController(length: 2, vsync: this);

  @override
  Widget build(BuildContext context) {
    final session = context.watch<AppSession>();
    return Scaffold(
      appBar: AppBar(
        backgroundColor: AppColors.bg,
        surfaceTintColor: Colors.transparent,
        automaticallyImplyLeading: false,
        titleSpacing: 18,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(session.user?.name ?? 'Service centre', style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w500)),
            Text('Service centre', style: TextStyle(fontSize: 10.5, color: AppColors.textMuted(0.5))),
          ],
        ),
        actions: [
          ScIconButton(icon: PhosphorIconsRegular.userCircle, onTap: () => showEditProfileSheet(context, session)),
          const SizedBox(width: 8),
          ScIconButton(icon: PhosphorIconsRegular.signOut, onTap: session.logout),
          const SizedBox(width: 8),
        ],
        bottom: TabBar(
          controller: _tabs,
          labelColor: AppColors.accent,
          unselectedLabelColor: AppColors.textMuted(0.5),
          indicatorColor: AppColors.accent,
          tabs: const [Tab(text: 'Accept product'), Tab(text: 'Accepted products')],
        ),
      ),
      body: TabBarView(controller: _tabs, children: [_AcceptTab(onAccepted: () => _tabs.animateTo(1)), const _AcceptedTab()]),
    );
  }
}

class _AcceptTab extends StatefulWidget {
  const _AcceptTab({required this.onAccepted});
  final VoidCallback onAccepted;
  @override
  State<_AcceptTab> createState() => _AcceptTabState();
}

class _AcceptTabState extends State<_AcceptTab> {
  final _serial = TextEditingController();
  bool _loading = false;
  String? _error;
  Map<String, dynamic>? _result;

  Future<void> _search() async {
    final sn = _serial.text.trim();
    if (sn.isEmpty) return;
    setState(() {
      _loading = true;
      _error = null;
      _result = null;
    });
    final session = context.read<AppSession>();
    try {
      final res = await session.api.request('GET', '/api/service-center/find-by-serial', query: {'serialNumber': sn});
      setState(() => _result = Map<String, dynamic>.from(res.data as Map));
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _accept() async {
    final r = _result!;
    final item = r['item'] as Map?;
    if (item == null) return;
    final session = context.read<AppSession>();
    final ok = await session.send('PUT', '/api/service-center/requests/${r['id']}/items/${item['serialNumber']}/accept', body: {}, success: 'Product accepted.');
    if (ok) {
      widget.onAccepted();
      setState(() => _result = null);
      _serial.clear();
    }
  }

  @override
  Widget build(BuildContext context) {
    final item = _result?['item'] as Map?;
    final alreadyAccepted = item?['acceptedByServiceCenterId'] != null;
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 14, 18, 24),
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
                  controller: _serial,
                  style: const TextStyle(fontSize: 14.5, fontFamily: 'monospace', color: AppColors.text),
                  decoration: InputDecoration(isDense: true, border: InputBorder.none, hintText: 'Scan or type a serial number', hintStyle: TextStyle(color: AppColors.textMuted(0.4))),
                  onSubmitted: (_) => _search(),
                ),
              ),
            ),
            const SizedBox(width: 9),
            ScIconButton(icon: PhosphorIconsRegular.magnifyingGlass, onTap: _search),
          ]),
          const SizedBox(height: 16),
          if (_loading) const Center(child: Padding(padding: EdgeInsets.only(top: 30), child: CircularProgressIndicator())),
          if (_error != null) EmptyState(icon: PhosphorIconsRegular.magnifyingGlass, text: _error!, padding: const EdgeInsets.only(top: 40)),
          if (_result != null && item != null) ...[
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('${_result!['rmaCode'] ?? ''}', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w500)),
                  const SizedBox(height: 6),
                  Text('${item['serialNumber'] ?? ''}', style: const TextStyle(fontSize: 13, fontFamily: 'monospace', color: AppColors.accent)),
                  const SizedBox(height: 8),
                  Text('${item['problemDescription'] ?? ''}', style: TextStyle(fontSize: 12.5, color: AppColors.textMuted(0.6))),
                ],
              ),
            ),
            const SizedBox(height: 14),
            if (alreadyAccepted) const ScTag('Already accepted') else ScButton(label: 'Accept this product', icon: PhosphorIconsRegular.downloadSimple, expand: true, onTap: _accept),
          ] else if (!_loading && _error == null)
            const EmptyState(icon: PhosphorIconsRegular.scan, text: 'Search a serial number to find its RMA.', padding: EdgeInsets.only(top: 40)),
        ],
      ),
    );
  }
}

class _AcceptedTab extends StatefulWidget {
  const _AcceptedTab();
  @override
  State<_AcceptedTab> createState() => _AcceptedTabState();
}

class _AcceptedTabState extends State<_AcceptedTab> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true;
  bool _loading = true;
  List<Map<String, dynamic>> _cards = [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final session = context.read<AppSession>();
    try {
      final res = await session.api.request('GET', '/api/service-center/requests');
      final requests = normalizeItems(res.data);
      final cards = <Map<String, dynamic>>[];
      for (final r in requests) {
        final products = (r['servicedProducts'] as List? ?? []).cast<Map>();
        final scUpdates = (r['serviceCenterStatusUpdates'] as List? ?? []).cast<Map>();
        for (final p in products) {
          for (final it in (p['items'] as List? ?? []).cast<Map>()) {
            final sn = '${it['serialNumber']}';
            final mine = scUpdates.where((u) => (u['details'] as Map?)?['item'] == sn).toList();
            final lastStatus = mine.isEmpty ? 'accepted' : '${mine.last['status'] ?? 'accepted'}';
            cards.add({
              'requestId': recordId(r),
              'rmaCode': r['rmaCode'],
              'productName': p['productName'],
              'modelNo': p['modelNo'],
              'serialNumber': sn,
              'problemDescription': it['problemDescription'],
              'status': lastStatus,
            });
          }
        }
      }
      setState(() => _cards = cards);
    } catch (e) {
      session.showToast(e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    if (_loading) return const Center(child: CircularProgressIndicator());
    if (_cards.isEmpty) return const EmptyState(icon: PhosphorIconsRegular.package, text: 'No accepted products yet.');
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.separated(
        padding: const EdgeInsets.fromLTRB(18, 14, 18, 24),
        itemCount: _cards.length,
        separatorBuilder: (_, _) => const SizedBox(height: 9),
        itemBuilder: (context, i) {
          final c = _cards[i];
          return ScListRow(
            title: '${c['serialNumber']}',
            sub: '${c['productName']} · ${c['modelNo'] ?? ''}',
            tag: ScTag.status('${c['status']}'),
            icon: PhosphorIconsRegular.package,
            meta: '${c['rmaCode']} · ${c['problemDescription'] ?? ''}',
            onTap: () => _updateStatus(c),
          );
        },
      ),
    );
  }

  Future<void> _updateStatus(Map<String, dynamic> c) async {
    final session = context.read<AppSession>();
    final body = await showDynamicFormSheet(context, title: 'Update status', subtitle: '${c['serialNumber']}', fields: [
      FieldSpec('status', 'Status', options: _kServiceCenterStatuses),
      const FieldSpec('details', 'Details'),
    ]);
    if (body == null) return;
    final ok = await session.send('PUT', '/api/service-center/requests/${c['requestId']}/items/${c['serialNumber']}/status', body: {'status': body['status'], 'details': {'notes': body['details']}}, success: 'Status updated.');
    if (ok) _load();
  }
}
