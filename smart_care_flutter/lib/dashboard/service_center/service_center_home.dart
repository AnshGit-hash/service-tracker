import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/api_client.dart' show pathSeg;
import '../../core/alerts.dart';
import '../../core/challan_view.dart' show formatDateTime;
import '../../core/helpers.dart';
import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/bottom_nav.dart';
import '../../widgets/polling_host.dart';
import '../shared/alerts_screen.dart';
import '../../widgets/common.dart';
import '../../widgets/scan_screen.dart';
import '../../widgets/dynamic_form_sheet.dart';
import '../../widgets/pdf_viewer_screen.dart';
import '../../widgets/sheet_scaffold.dart';
import '../shared/profile_screen.dart';

// Must match the website's vocabulary exactly (components/modals/service-center-status-modal.tsx
// and the serviceCenterStatusColors map in service-details-modal.tsx) — the backend stores and
// returns whatever raw string either client sends, with no server-side enum validation, so a
// status set from one client that isn't in the other's list renders unstyled there.
const _kServiceCenterStatuses = ['accepted', 'under_repair', 'awaiting_parts', 'ready_for_pickup', 'rejected'];

/// Service-centre app: the Queue (this centre's accepted items, with the
/// short service-centre status vocabulary — see CURRENT_ARCHITECTURE.md §3 /
/// API_REFERENCE.md `service-center`), Accept-by-serial, and Profile, in the
/// design's bottom-nav shell.
class ServiceCenterHome extends StatefulWidget {
  const ServiceCenterHome({super.key});
  @override
  State<ServiceCenterHome> createState() => _ServiceCenterHomeState();
}

class _ServiceCenterHomeState extends State<ServiceCenterHome> {
  int _tab = 0;

  /// Bumped after a product is accepted so the (kept-alive) queue reloads.
  final _queueRefresh = ValueNotifier<int>(0);
  final _queueKey = GlobalKey<_QueueTabState>();

  @override
  void dispose() {
    _queueRefresh.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tabs = [
      NavSpec(icon: PhosphorIconsRegular.handshake, iconFilled: PhosphorIconsFill.handshake, label: 'Queue', screen: _QueueTab(key: _queueKey, refresh: _queueRefresh)),
      NavSpec(
        icon: PhosphorIconsRegular.scan,
        iconFilled: PhosphorIconsFill.scan,
        label: 'By serial',
        screen: _AcceptTab(onAccepted: () {
          _queueRefresh.value++;
          setState(() => _tab = 0);
        }),
      ),
      const NavSpec(
        icon: PhosphorIconsRegular.package,
        iconFilled: PhosphorIconsFill.package,
        label: 'Challans',
        screen: _ChallansTab(),
      ),
      NavSpec(
        icon: PhosphorIconsRegular.bell,
        iconFilled: PhosphorIconsFill.bell,
        label: 'Alerts',
        badge: context.watch<AlertsStore>().unread > 0 ? '${context.watch<AlertsStore>().unread}' : null,
        screen: const AlertsScreen(showBack: false),
      ),
      NavSpec(icon: PhosphorIconsRegular.user, iconFilled: PhosphorIconsFill.user, label: 'Profile', screen: const ProfileScreen()),
    ];
    return PollingHost(
      every: const Duration(minutes: 3),
      onTick: () async => _queueKey.currentState?._load(quiet: true),
      child: NavShell(tabs: tabs, index: _tab, onTap: (i) => setState(() => _tab = i), onAlertArrival: () => _queueRefresh.value++),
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
      if (!mounted) return;
      setState(() => _result = Map<String, dynamic>.from(res.data as Map));
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _accept() async {
    final r = _result!;
    final item = r['item'] as Map?;
    if (item == null) return;
    final session = context.read<AppSession>();
    final ok = await session.send('PUT', '/api/service-center/requests/${r['id']}/items/${pathSeg(item['serialNumber'])}/accept', body: {}, success: 'Product accepted.');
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
    return Scaffold(
      appBar: AppHeader(title: 'Find by serial', subtitle: '${context.watch<AppSession>().user?.name ?? 'Service centre'} queue', showBack: false),
      body: SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(18, 2, 18, 24),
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
                  style: const TextStyle(fontSize: 14.5, fontFamily: 'Menlo', fontFamilyFallback: ['monospace'], color: AppColors.text),
                  decoration: InputDecoration(isDense: true, border: InputBorder.none, hintText: 'Scan or type a serial number', hintStyle: TextStyle(color: AppColors.textMuted(0.4))),
                  onSubmitted: (_) => _search(),
                ),
              ),
            ),
            const SizedBox(width: 9),
            ScIconButton(
              icon: PhosphorIconsRegular.scan,
              onTap: () async {
                final v = await scanCode(context, title: 'Scan a serial number');
                if (v == null || !mounted) return;
                _serial.text = v;
                _search();
              },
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
                  Row(children: [
                    Expanded(child: Text('${item['serialNumber'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 13, fontFamily: 'Menlo', fontFamilyFallback: ['monospace'], letterSpacing: 0.3, fontWeight: FontWeight.w500))),
                    Text('${_result!['rmaCode'] ?? ''}', style: const TextStyle(fontSize: 11.5, color: AppColors.accent)),
                  ]),
                  if ('${item['problemDescription'] ?? ''}'.isNotEmpty) ...[
                    const SizedBox(height: 8),
                    Text('${item['problemDescription']}', style: TextStyle(fontSize: 12.5, height: 1.4, color: AppColors.textMuted(0.6))),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 14),
            if (alreadyAccepted) const ScTag('Already accepted') else ScButton(label: 'Accept this product', icon: PhosphorIconsRegular.downloadSimple, expand: true, onTap: _accept),
          ] else if (!_loading && _error == null)
            const EmptyState(icon: PhosphorIconsRegular.scan, text: 'Search a serial number to find its RMA.', padding: EdgeInsets.only(top: 40)),
        ],
      ),
      ),
    );
  }
}

class _QueueTab extends StatefulWidget {
  const _QueueTab({super.key, required this.refresh});
  final ValueNotifier<int> refresh;
  @override
  State<_QueueTab> createState() => _QueueTabState();
}

class _QueueTabState extends State<_QueueTab> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true;
  bool _loading = true;
  List<Map<String, dynamic>> _cards = [];
  String _filter = 'All';

  @override
  void initState() {
    super.initState();
    widget.refresh.addListener(_onRefresh);
    _load();
  }

  @override
  void dispose() {
    widget.refresh.removeListener(_onRefresh);
    super.dispose();
  }

  void _onRefresh() => _load();

  /// [quiet] is a background refresh: no spinner, and a failure isn't shown.
  Future<void> _load({bool quiet = false}) async {
    if (!quiet) setState(() => _loading = true);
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
      if (!quiet) session.showToast(friendlyError(e), error: true);
    } finally {
      if (mounted && !quiet) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final filterOptions = ['All', ..._kServiceCenterStatuses.map(labelize)];
    final shown = _filter == 'All' ? _cards : _cards.where((c) => labelize('${c['status']}') == _filter).toList();
    return Scaffold(
      appBar: AppHeader(
        title: 'Queue',
        subtitle: '${_cards.length} ${_cards.length == 1 ? 'item' : 'items'} · ${context.watch<AppSession>().user?.name ?? 'Service centre'}',
        showBack: false,
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.fromLTRB(14, 2, 14, 24),
                children: [
                  if (_cards.isNotEmpty) ...[
                    FilterChips(options: filterOptions, value: _filter, onChanged: (v) => setState(() => _filter = v)),
                    const SizedBox(height: 12),
                  ],
                  if (shown.isEmpty)
                    EmptyState(icon: PhosphorIconsRegular.package, text: _cards.isEmpty ? 'Queue is clear. Accept a product from the By serial tab.' : 'No items with this status')
                  else
                    for (final c in shown) ...[
                      ScListRow(
                        title: '${c['serialNumber']}',
                        monoTitle: true,
                        sub: '${c['productName'] ?? ''} · ${c['modelNo'] ?? ''}',
                        tag: ScTag.status('${c['status']}'),
                        icon: PhosphorIconsRegular.package,
                        meta: '${c['problemDescription'] ?? ''}',
                        flag: '${c['rmaCode'] ?? ''}',
                        onTap: () => _updateStatus(c),
                      ),
                      const SizedBox(height: 9),
                    ],
                ],
              ),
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
    final ok = await session.send('PUT', '/api/service-center/requests/${c['requestId']}/items/${pathSeg(c['serialNumber'])}/status', body: {'status': body['status'], 'details': {'notes': body['details']}}, success: 'Status updated.');
    if (ok) _load();
  }
}

/// Shipments dispatched to this service centre — read-only, matched
/// server-side by phone number (see serviceCenter.service.ts
/// getIncomingChallans). Nothing here is markable as received; that stays a
/// firm-side action on the dispatching end.
class _ChallansTab extends StatefulWidget {
  const _ChallansTab();
  @override
  State<_ChallansTab> createState() => _ChallansTabState();
}

class _ChallansTabState extends State<_ChallansTab> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true;
  bool _loading = true;
  List<Map<String, dynamic>> _challans = [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load({bool quiet = false}) async {
    if (!quiet) setState(() => _loading = true);
    final session = context.read<AppSession>();
    try {
      final res = await session.api.request('GET', '/api/service-center/challans');
      setState(() => _challans = normalizeItems(res.data));
    } catch (e) {
      if (!quiet) session.showToast(friendlyError(e), error: true);
    } finally {
      if (mounted && !quiet) setState(() => _loading = false);
    }
  }

  void _openDetails(Map<String, dynamic> c) {
    final items = (c['items'] as List? ?? []).cast<Map>();
    final pdfUrl = '${c['pdfUrl'] ?? ''}';
    showScSheet(
      context,
      title: '${c['challanNumber'] ?? ''}',
      subtitle: 'From ${c['firmName'] ?? ''} · ${formatDateTime(c['createdAt'])}',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          for (final it in items) ...[
            Container(
              margin: const EdgeInsets.only(bottom: 8),
              padding: const EdgeInsets.all(11),
              decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('${it['productName'] ?? ''}${it['modelNo'] != null && '${it['modelNo']}'.isNotEmpty ? ' · ${it['modelNo']}' : ''}', style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w500)),
                  const SizedBox(height: 4),
                  Text('${it['serialNumber'] ?? ''}', style: TextStyle(fontSize: 12, fontFamily: 'Menlo', fontFamilyFallback: const ['monospace'], color: AppColors.textMuted(0.6))),
                ],
              ),
            ),
          ],
          if ('${c['notes'] ?? ''}'.isNotEmpty) ...[
            const SizedBox(height: 6),
            Text('Notes: ${c['notes']}', style: TextStyle(fontSize: 12.5, color: AppColors.textMuted(0.6))),
          ],
          const SizedBox(height: 14),
          if (pdfUrl.isNotEmpty && pdfUrl != 'null')
            ScButton(label: 'View challan PDF', icon: PhosphorIconsRegular.filePdf, expand: true, onTap: () {
              Navigator.of(context).pop();
              openDocument(context, pdfUrl, title: 'Challan ${c['challanNumber'] ?? ''}');
            })
          else
            const InfoBanner(icon: PhosphorIconsRegular.filePdf, text: 'No PDF has been generated for this challan yet.'),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    return Scaffold(
      appBar: AppHeader(
        title: 'Challans',
        subtitle: '${_challans.length} received · ${context.watch<AppSession>().user?.name ?? 'Service centre'}',
        showBack: false,
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _load,
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.fromLTRB(14, 2, 14, 24),
                children: [
                  if (_challans.isEmpty)
                    const EmptyState(icon: PhosphorIconsRegular.package, text: 'No shipments have been sent to you yet.')
                  else
                    for (final c in _challans) ...[
                      ScListRow(
                        title: '${c['challanNumber'] ?? ''}',
                        monoTitle: true,
                        sub: 'From ${c['firmName'] ?? ''}',
                        tag: ScTag.status('${c['status'] ?? ''}'),
                        icon: PhosphorIconsRegular.package,
                        meta: formatDateTime(c['createdAt']),
                        flag: '${(c['items'] as List? ?? []).length} items',
                        onTap: () => _openDetails(c),
                      ),
                      const SizedBox(height: 9),
                    ],
                ],
              ),
            ),
    );
  }
}
