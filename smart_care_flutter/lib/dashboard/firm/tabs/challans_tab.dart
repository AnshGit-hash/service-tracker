import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/challan_view.dart';
import '../../../core/helpers.dart';
import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../../../widgets/dynamic_form_sheet.dart';
import '../../../widgets/pdf_viewer_screen.dart';
import '../../../widgets/sheet_scaffold.dart';
import '../../shared/error_retry.dart';
import '../challan_details.dart';
import '../create_challan_screen.dart';
import '../mark_sent_sheet.dart';
import '../receive_challan_screen.dart';
import '../received_history_screen.dart';
import '../firm_data.dart';
import '../../shared/access_notice.dart';

class ChallansTab extends StatefulWidget {
  const ChallansTab({super.key});
  @override
  State<ChallansTab> createState() => _ChallansTabState();
}

class _ChallansTabState extends State<ChallansTab> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true;
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _challans = [];
  final _query = TextEditingController();
  String _status = 'all';

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final d = context.read<FirmData>();
    try {
      final res = await d.session.api.request('GET', '/api/firm-admin/transport-challans');
      _challans = normalizeItems(res.data);
      _error = null;
    } catch (e) {
      _error = friendlyError(e);
    }
    if (mounted) setState(() => _loading = false);
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final d = context.watch<FirmData>();
    final q = _query.text.trim().toLowerCase();
    final list = _challans.where((c) => _status == 'all' || '${c['status']}' == _status).where((c) => q.isEmpty || prettyJson(c).toLowerCase().contains(q)).toList();
    // Filter chips for the statuses that actually occur, in a stable order.
    const order = ['open', 'sent', 'partially_received', 'fully_received'];
    final present = _challans.map((c) => '${c['status']}').toSet();
    final options = ['all', ...order.where(present.contains), ...present.where((s) => !order.contains(s) && s != 'null')];

    return Scaffold(
      appBar: AppHeader(
        title: 'Transport challans',
        subtitle: _loading && _challans.isEmpty ? null : '${_challans.length} ${_challans.length == 1 ? 'challan' : 'challans'} · outward and inward',
        actions: [
          ScIconButton(icon: PhosphorIconsRegular.clockCounterClockwise, onTap: () => _openHistory(d)),
          ScIconButton(icon: PhosphorIconsRegular.trayArrowDown, onTap: () => _receiveItems(d)),
        ],
      ),
      floatingActionButton: WriteFab(
        onPressed: () => _createChallan(d),
        child: const Icon(PhosphorIconsRegular.plus),
      ),
      body: Padding(
        padding: const EdgeInsets.fromLTRB(14, 2, 14, 0),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ScSearchBar(controller: _query, hint: 'Challan no. or centre', onChanged: (_) => setState(() {})),
            if (options.length > 2) ...[
              const SizedBox(height: 10),
              FilterChips(options: options, value: options.contains(_status) ? _status : 'all', onChanged: (v) => setState(() => _status = v)),
            ],
            const SizedBox(height: 12),
            Expanded(
              child: _loading && _challans.isEmpty
                  ? const Center(child: CircularProgressIndicator())
                  : RefreshIndicator(
                      onRefresh: _load,
                      child: list.isEmpty
                          ? ListView(
                              physics: const AlwaysScrollableScrollPhysics(),
                              children: [
                                if (_error != null && _challans.isEmpty)
                                  ErrorRetry(message: _error!, onRetry: _load)
                                else
                                  EmptyState(icon: PhosphorIconsRegular.truck, text: _challans.isEmpty ? 'No transport challans yet.' : 'No challans match.'),
                              ],
                            )
                          : ListView.separated(
                              physics: const AlwaysScrollableScrollPhysics(),
                              padding: const EdgeInsets.only(bottom: 100),
                              itemCount: list.length,
                              separatorBuilder: (_, _) => const SizedBox(height: 9),
                              itemBuilder: (context, i) => _row(d, list[i]),
                            ),
                    ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _row(FirmData d, Map<String, dynamic> c) {
    final status = '${c['status'] ?? 'open'}';
    final items = (c['items'] as List? ?? []);
    return ScListRow(
      title: '${c['challanNumber'] ?? recordId(c)}',
      monoTitle: true,
      sub: '${c['serviceCenterName'] ?? ''}',
      tag: ScTag.status(status),
      icon: PhosphorIconsRegular.truck,
      meta: '${items.length} ${items.length == 1 ? 'item' : 'items'} · ${formatDate(c['createdAt'])}',
      onTap: () => _detail(d, c),
    );
  }

  void _detail(FirmData d, Map<String, dynamic> c) {
    final status = '${c['status'] ?? 'open'}';
    final locked = status != 'open';
    final items = (c['items'] as List? ?? []).cast<Map>();
    showScSheet(
      context,
      title: '${c['challanNumber'] ?? ''}',
      subtitle: '${c['serviceCenterName'] ?? ''}',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ChallanDetails(challan: c),
          const SizedBox(height: 16),
          if (status == 'open')
            ScButton(
              label: 'Mark sent',
              icon: PhosphorIconsRegular.truck,
              expand: true,
              onTap: () {
                Navigator.of(context).pop();
                _markSent(d, c);
              },
            ),
          if (d.session.user?.role == 'firmAdmin' && items.any((it) => it['received'] == true)) ...[
            const SizedBox(height: 9),
            ScButton(
              label: 'Reverse a receive entry',
              icon: PhosphorIconsRegular.arrowsClockwise,
              kind: ScButtonKind.secondary,
              expand: true,
              onTap: () => _reverseReceive(d, c, items),
            ),
          ],
          const SizedBox(height: 9),
          if (c['pdfUrl'] != null)
            ScButton(label: 'View challan PDF', icon: PhosphorIconsRegular.filePdf, kind: ScButtonKind.secondary, expand: true, onTap: () => openDocument(context, '${c['pdfUrl']}', title: '${c['challanNumber'] ?? 'Challan'}'))
          else
            ScButton(
              label: 'Regenerate PDF',
              icon: PhosphorIconsRegular.arrowsClockwise,
              kind: ScButtonKind.secondary,
              expand: true,
              onTap: () async {
                Navigator.of(context).pop();
                await d.send('POST', '/api/firm-admin/transport-challans/${recordId(c)}/regenerate-pdf', body: {}, success: 'PDF generated.', refresh: false);
                _load();
              },
            ),
          const SizedBox(height: 9),
          ScButton(
            label: 'Edit',
            kind: ScButtonKind.secondary,
            expand: true,
            onTap: () {
              Navigator.of(context).pop();
              _editChallan(d, c);
            },
          ),
          if (!locked) ...[
            const SizedBox(height: 9),
            ScButton(
              label: 'Delete',
              kind: ScButtonKind.danger,
              expand: true,
              onTap: () async {
                Navigator.of(context).pop();
                await d.send('DELETE', '/api/firm-admin/transport-challans/${recordId(c)}', success: 'Challan deleted.', refresh: false);
                _load();
              },
            ),
          ],
        ],
      ),
    );
  }

  /// Optional courier/hand-carry dispatch details — split across the
  /// challan's items and added to each customer's balance server-side. See
  /// `PUT /api/firm-admin/transport-challans/{id}/status` `logistics` body.
  Future<void> _markSent(FirmData d, Map<String, dynamic> c) async {
    final result = await showMarkSentSheet(context, challan: c, onError: (m) => d.session.showToast(m, error: true));
    if (result == null) return;
    final logistics = result['logistics'];
    await d.send('PUT', '/api/firm-admin/transport-challans/${recordId(c)}/status', body: {'status': 'sent', 'logistics': ?logistics}, success: 'Challan marked sent.');
    _load();
  }

  /// firmAdmin-only — undoes a `receive` entry (see API_REFERENCE.md
  /// `POST /api/firm-admin/transport-challans/reverse-receive`).
  Future<void> _reverseReceive(FirmData d, Map<String, dynamic> c, List<Map> items) async {
    final received = items.where((it) => it['received'] == true).toList();
    final serial = await showDialog<String>(
      context: context,
      builder: (context) => SimpleDialog(
        backgroundColor: AppColors.surface,
        title: const Text('Reverse which item?'),
        children: received.map((it) => SimpleDialogOption(onPressed: () => Navigator.of(context).pop('${it['serialNumber']}'), child: Text('${it['productName']} · ${it['serialNumber']}'))).toList(),
      ),
    );
    if (serial == null || !mounted) return;
    final body = await showDynamicFormSheet(context, title: 'Reverse receive', subtitle: serial, submitLabel: 'Reverse', fields: const [FieldSpec('reason', 'Reason (optional)', multiline: true)]);
    if (body == null || !mounted) return;
    Navigator.of(context).pop();
    await d.send('POST', '/api/firm-admin/transport-challans/reverse-receive', body: {'challanId': recordId(c), 'serialNumber': serial, 'reason': body['reason']}, success: 'Receive entry reversed.', refresh: false);
    _load();
  }

  /// Full challan edit — notes, weight, and (unlike the old notes-only
  /// edit) the item list itself. Employees can only re-pick items while
  /// the challan is still `open`; firmAdmin can also do so after it's
  /// been sent — the backend enforces the same rule, see `PUT
  /// /api/firm-admin/transport-challans/{id}` in `edit-transport-challan-modal.tsx`.
  /// Already-received items can't be removed here (reverse-receive first).
  Future<void> _editChallan(FirmData d, Map<String, dynamic> c) async {
    final canEditItems = c['status'] == 'open' || d.session.user?.role == 'firmAdmin';
    final notes = TextEditingController(text: '${c['notes'] ?? ''}');
    final weight = TextEditingController(text: '${c['weight'] ?? ''}');
    final search = TextEditingController();
    final currentItems = (c['items'] as List? ?? []).cast<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
    String itemKey(Map it) => it['replacementStockId'] != null ? 'stock-${it['replacementStockId']}' : '${it['serviceRequestId']}-${it['serialNumber']}';
    final selectedKeys = <String>{for (final it in currentItems) itemKey(it)};
    var stock = List<Map<String, dynamic>>.from(currentItems);
    var loadingStock = canEditItems;
    var initialized = false;

    Future<void> loadStock(void Function(void Function()) setState) async {
      setState(() => loadingStock = true);
      try {
        final q = search.text.trim();
        final res = await d.session.api.request('GET', '/api/firm-admin/transport-challans/stock${q.isEmpty ? '' : '?search=${Uri.encodeQueryComponent(q)}'}');
        final fetched = normalizeItems(res.data);
        final fetchedKeys = fetched.map(itemKey).toSet();
        final missing = currentItems.where((it) => !fetchedKeys.contains(itemKey(it))).toList();
        setState(() {
          stock = [...missing, ...fetched];
          loadingStock = false;
        });
      } catch (e) {
        d.session.showToast(friendlyError(e), error: true);
        setState(() => loadingStock = false);
      }
    }

    await showScSheet<void>(
      context,
      title: 'Edit challan',
      subtitle: '${c['challanNumber'] ?? ''}',
      child: StatefulBuilder(builder: (context, setState) {
        if (canEditItems && !initialized) {
          initialized = true;
          WidgetsBinding.instance.addPostFrameCallback((_) => loadStock(setState));
        }
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (!canEditItems)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(color: AppColors.warning.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(AppRadius.sm)),
                  child: const Text('This challan is no longer open — only notes and weight can be edited.', style: TextStyle(fontSize: 11.5)),
                ),
              ),
            SectionLabel(canEditItems ? 'Manage items (add / remove)' : 'Included items', padding: const EdgeInsets.only(bottom: 8)),
            if (canEditItems)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: ScSearchBar(controller: search, hint: 'Search stock', onChanged: (_) => loadStock(setState)),
              ),
            if (!canEditItems)
              ...currentItems.map((it) => Padding(
                    padding: const EdgeInsets.only(bottom: 7),
                    child: SelectableUnitRow(sn: '${it['serialNumber']}', name: '${unitLine(it)} · ${it['received'] == true ? 'Received' : 'Pending'}', selected: true, onTap: null),
                  ))
            else if (loadingStock)
              const Padding(padding: EdgeInsets.symmetric(vertical: 12), child: Center(child: CircularProgressIndicator()))
            else if (stock.isEmpty)
              Text('No matching stock found.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.5)))
            else
              ...stock.map((item) {
                final key = itemKey(item);
                final sel = selectedKeys.contains(key);
                final received = item['received'] == true;
                return Padding(
                  padding: const EdgeInsets.only(bottom: 7),
                  child: SelectableUnitRow(
                    sn: '${item['serialNumber']}',
                    name: '${unitLine(item)}${received ? ' · Received (locked)' : ''}',
                    selected: sel,
                    onTap: received
                        ? () => d.session.showToast('Reverse this receive first to remove it from the challan.', error: true)
                        : () => setState(() => sel ? selectedKeys.remove(key) : selectedKeys.add(key)),
                  ),
                );
              }),
            if (canEditItems) ...[
              const SizedBox(height: 6),
              Align(alignment: Alignment.centerRight, child: Text('${selectedKeys.length} item${selectedKeys.length == 1 ? '' : 's'} included', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.6)))),
            ],
            const SizedBox(height: 16),
            ScField(label: 'Weight', controller: weight, hint: 'e.g. 12 kg'),
            const SizedBox(height: 12),
            ScField(label: 'Notes / instructions', controller: notes, maxLines: 3),
            const SizedBox(height: 16),
            ScButton(
              label: 'Save changes',
              expand: true,
              onTap: () async {
                if (canEditItems && selectedKeys.isEmpty) {
                  d.session.showToast('Challan must have at least one item.', error: true);
                  return;
                }
                final body = <String, dynamic>{'notes': notes.text.trim(), 'weight': weight.text.trim()};
                if (canEditItems) {
                  final selectedItems = stock.where((it) => selectedKeys.contains(itemKey(it))).toList();
                  body['items'] = selectedItems
                      .map((item) => item['replacementStockId'] != null
                          ? {
                              'replacementStockId': item['replacementStockId'],
                              'serialNumber': item['serialNumber'],
                              'productName': item['productName'],
                              'modelNo': item['modelNo'],
                              'problemDescription': item['problemDescription'],
                            }
                          : {
                              'serviceRequestId': item['serviceRequestId'],
                              'rmaCode': item['rmaCode'],
                              'customerName': item['customerName'],
                              'serialNumber': item['serialNumber'],
                              'productName': item['productName'],
                              'modelNo': item['modelNo'],
                              'problemDescription': item['problemDescription'],
                              'startingStatus': item['status'] ?? item['startingStatus'],
                            })
                      .toList();
                }
                Navigator.of(context).pop();
                await d.send('PUT', '/api/firm-admin/transport-challans/${recordId(c)}', body: body, success: 'Challan updated.', refresh: false);
                _load();
              },
            ),
          ],
        );
      }),
    );
  }

  /// The full-screen "New transport challan" (searchable service centre with inline add, units found by
  /// serial number or RMA code).
  Future<void> _createChallan(FirmData d) async {
    final created = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => ChangeNotifierProvider.value(value: d, child: const CreateChallanScreen())));
    if (created == true) _load();
  }

  /// The full-screen "Receive items" (search by challan number or serial number, tick, say what was done).
  Future<void> _receiveItems(FirmData d) async {
    if (receivableUnits(_challans).isEmpty) {
      d.session.showToast('No pending sent items to receive.');
      return;
    }
    final received = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => ChangeNotifierProvider.value(value: d, child: ReceiveChallanScreen(challans: _challans))));
    if (received == true) _load();
  }

  /// Every received unit across every challan, searchable/date-filterable/
  /// exportable, with inline reversal — mirrors the website's "Received
  /// History" tab (see received_history_screen.dart).
  Future<void> _openHistory(FirmData d) async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChangeNotifierProvider.value(value: d, child: ReceivedHistoryScreen(challans: _challans))));
    _load();
  }
}
