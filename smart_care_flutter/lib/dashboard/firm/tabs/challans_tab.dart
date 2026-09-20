import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../../../widgets/dynamic_form_sheet.dart';
import '../../../widgets/sheet_scaffold.dart';
import '../../shared/error_retry.dart';
import '../firm_data.dart';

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
      _error = e.toString();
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
        actions: [ScIconButton(icon: PhosphorIconsRegular.trayArrowDown, onTap: () => _receiveItems(d))],
      ),
      floatingActionButton: FloatingActionButton(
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
      meta: '${items.length} items · ${formatDate(c['createdAt'])}',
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
          FactCard(rows: [
            FactRow(k: 'Status', v: labelize(status)),
            FactRow(k: 'Items', v: '${items.length}'),
            FactRow(k: 'Notes', v: '${c['notes'] ?? '—'}'),
          ]),
          const SizedBox(height: 14),
          ...items.map((it) => Padding(padding: const EdgeInsets.only(bottom: 6), child: Text('${it['productName'] ?? ''} · ${it['serialNumber'] ?? ''}', style: const TextStyle(fontSize: 12.5)))),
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
            ScButton(label: 'Open PDF', icon: PhosphorIconsRegular.filePdf, kind: ScButtonKind.secondary, expand: true, onTap: () => openExternalUrl(context, '${c['pdfUrl']}'))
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
    final body = await showDynamicFormSheet(context, title: 'Mark sent', subtitle: 'Courier / hand-carry details (optional)', submitLabel: 'Confirm mark sent', fields: const [
      FieldSpec('mode', 'Dispatch mode', options: ['courier', 'hand_carry']),
      FieldSpec('courierName', 'Courier name'),
      FieldSpec('docketNumber', 'Docket / tracking no.'),
      FieldSpec('personName', 'Person name (required for hand-carry)'),
      FieldSpec('totalCourierCharge', 'Total charge (Rs.), split across items', number: true),
    ]);
    if (body == null) return;
    final mode = body['mode'] == 'hand_carry' ? 'hand_carry' : 'courier';
    final hasDetails = ['courierName', 'docketNumber', 'personName', 'totalCourierCharge'].any((k) => (body[k] ?? '').trim().isNotEmpty);
    if (mode == 'hand_carry' && hasDetails && (body['personName'] ?? '').trim().isEmpty) {
      d.session.showToast('Person name is required for hand-carry dispatch.', error: true);
      return;
    }
    final reqBody = <String, dynamic>{'status': 'sent'};
    if (hasDetails) {
      reqBody['logistics'] = {
        'mode': mode,
        'courierName': body['courierName'],
        'docketNumber': body['docketNumber'],
        'personName': body['personName'],
        'totalCourierCharge': double.tryParse(body['totalCourierCharge'] ?? '') ?? 0,
      };
    }
    await d.send('PUT', '/api/firm-admin/transport-challans/${recordId(c)}/status', body: reqBody, success: 'Challan marked sent.');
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
    String itemKey(Map it) => '${it['serviceRequestId']}-${it['serialNumber']}';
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
        d.session.showToast(e.toString(), error: true);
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
                    child: SelectableUnitRow(sn: '${it['serialNumber']}', name: '${it['productName'] ?? ''} · ${it['received'] == true ? 'Received' : 'Pending'}', selected: true, onTap: null),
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
                    name: '${item['productName'] ?? ''}${received ? ' · Received (locked)' : ''}',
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
                      .map((item) => {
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

  Future<void> _createChallan(FirmData d) async {
    List<Map<String, dynamic>> contacts = [];
    List<Map<String, dynamic>> stock = [];
    try {
      final results = await Future.wait([
        d.session.api.request('GET', '/api/firm-admin/service-contacts'),
        d.session.api.request('GET', '/api/firm-admin/transport-challans/stock'),
      ]);
      contacts = normalizeItems(results[0].data);
      stock = normalizeItems(results[1].data);
    } catch (e) {
      d.session.showToast(e.toString(), error: true);
      return;
    }
    if (!mounted) return;

    String? centerId;
    final selected = <String>{};
    final notes = TextEditingController();
    await showScSheet<void>(
      context,
      title: 'Create transport challan',
      child: StatefulBuilder(builder: (context, setState) {
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const SectionLabel('Service centre'),
            if (contacts.isEmpty) Text('No service centres yet.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.5))),
            ...contacts.map((c) {
              final id = recordId(c);
              return Padding(padding: const EdgeInsets.only(bottom: 7), child: RadioRow(label: '${c['name']}', selected: centerId == id, onTap: () => setState(() => centerId = id)));
            }),
            const SizedBox(height: 16),
            const SectionLabel('Units to send'),
            if (stock.isEmpty) Text('Nothing eligible to dispatch right now.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.5))),
            ...stock.map((item) {
              final sn = '${item['serialNumber']}';
              return Padding(
                padding: const EdgeInsets.only(bottom: 7),
                child: SelectableUnitRow(sn: sn, name: '${item['productName'] ?? ''}', selected: selected.contains(sn), onTap: () => setState(() => selected.contains(sn) ? selected.remove(sn) : selected.add(sn))),
              );
            }),
            const SizedBox(height: 16),
            ScField(label: 'Notes (optional)', controller: notes, maxLines: 2),
            const SizedBox(height: 16),
            ScButton(
              label: selected.isEmpty ? 'Tick the units to send' : 'Create challan for ${selected.length} unit${selected.length == 1 ? '' : 's'}',
              expand: true,
              onTap: centerId == null || selected.isEmpty
                  ? null
                  : () async {
                      final items = stock.where((s) => selected.contains('${s['serialNumber']}')).toList();
                      final centerName = contacts.firstWhere((c) => recordId(c) == centerId)['name'];
                      Navigator.of(context).pop();
                      await d.send('POST', '/api/firm-admin/transport-challans', body: {
                        'serviceCenterId': centerId,
                        'serviceCenterName': centerName,
                        'notes': notes.text.trim(),
                        'items': items
                            .map((item) => {
                                  'serviceRequestId': item['serviceRequestId'],
                                  'rmaCode': item['rmaCode'],
                                  'customerName': item['customerName'],
                                  'serialNumber': item['serialNumber'],
                                  'productName': item['productName'],
                                  'modelNo': item['modelNo'],
                                  'problemDescription': item['problemDescription'],
                                  'status': item['status'],
                                })
                            .toList(),
                      }, success: 'Transport challan created.');
                      _load();
                    },
            ),
          ],
        );
      }),
    );
  }

  Future<void> _receiveItems(FirmData d) async {
    List<Map<String, dynamic>> receivable = [];
    for (final c in _challans.where((c) => ['sent', 'partially_received'].contains(c['status']))) {
      final items = c['items'];
      if (items is List) {
        for (final item in items) {
          if (item is Map && item['received'] != true) {
            receivable.add({...Map<String, dynamic>.from(item), 'originChallanId': recordId(c), 'challanNumber': c['challanNumber'], 'serviceCenterName': c['serviceCenterName']});
          }
        }
      }
    }
    if (receivable.isEmpty) {
      d.session.showToast('No pending sent items to receive.');
      return;
    }
    final selected = <String>{};
    final actions = <String, String>{for (final it in receivable) '${it['serialNumber']}': 'repaired'};
    final repairCosts = <String, String>{};
    final newSerials = <String, String>{};
    final remarks = <String, String>{};

    await showScSheet<void>(
      context,
      title: 'Receive items',
      child: StatefulBuilder(builder: (context, setState) {
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ...receivable.map((item) {
              final sn = '${item['serialNumber']}';
              final sel = selected.contains(sn);
              return Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    SelectableUnitRow(sn: sn, name: '${item['productName']} · ${item['challanNumber']}', selected: sel, onTap: () => setState(() => sel ? selected.remove(sn) : selected.add(sn))),
                    if (sel)
                      Padding(
                        padding: const EdgeInsets.only(top: 8, left: 4, right: 4),
                        child: Column(
                          children: [
                            Wrap(spacing: 8, children: [
                              for (final a in ['repaired', 'replaced', 'returned_unrepaired'])
                                Material(
                                  color: Colors.transparent,
                                  child: InkWell(
                                    onTap: () => setState(() => actions[sn] = a),
                                    borderRadius: BorderRadius.circular(20),
                                    child: Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
                                      decoration: BoxDecoration(border: Border.all(color: actions[sn] == a ? AppColors.accent : AppColors.divider), borderRadius: BorderRadius.circular(20)),
                                      child: Text(labelize(a), style: TextStyle(fontSize: 11, color: actions[sn] == a ? AppColors.accent : AppColors.text)),
                                    ),
                                  ),
                                ),
                            ]),
                            const SizedBox(height: 8),
                            ScField(label: 'Repair cost (₹)', hint: '0', onChanged: (v) => repairCosts[sn] = v),
                            if (actions[sn] == 'replaced') ...[
                              const SizedBox(height: 8),
                              ScField(label: 'New serial number', onChanged: (v) => newSerials[sn] = v),
                            ],
                            const SizedBox(height: 8),
                            ScField(label: 'Remarks (optional)', onChanged: (v) => remarks[sn] = v),
                          ],
                        ),
                      ),
                  ],
                ),
              );
            }),
            const SizedBox(height: 12),
            ScButton(
              label: 'Receive ${selected.length}',
              expand: true,
              onTap: selected.isEmpty
                  ? null
                  : () async {
                      for (final sn in selected) {
                        if (actions[sn] == 'replaced' && (newSerials[sn] ?? '').trim().isEmpty) {
                          d.session.showToast('New serial number required for replaced items.', error: true);
                          return;
                        }
                      }
                      final items = receivable.where((it) => selected.contains('${it['serialNumber']}')).toList();
                      Navigator.of(context).pop();
                      await d.send('POST', '/api/firm-admin/transport-challans/receive', body: {
                        'items': items
                            .map((it) => {
                                  'originChallanId': it['originChallanId'],
                                  'serialNumber': it['serialNumber'],
                                  'action': actions['${it['serialNumber']}'],
                                  'repairCost': num.tryParse(repairCosts['${it['serialNumber']}'] ?? '0') ?? 0,
                                  'newSerialNumber': newSerials['${it['serialNumber']}'] ?? '',
                                  'remarks': remarks['${it['serialNumber']}'] ?? '',
                                })
                            .toList(),
                      }, success: 'Items received.');
                      _load();
                    },
            ),
          ],
        );
      }),
    );
  }
}
