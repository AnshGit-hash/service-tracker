import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/helpers.dart';
import '../../core/onsite_branch.dart';
import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/dynamic_form_sheet.dart';
import '../../widgets/sheet_scaffold.dart';
import '../shared/error_retry.dart';
import '../shared/access_notice.dart';

const _kStatusFilters = ['all', 'in_transit', 'received', 'cancelled'];

bool _isBranchSide(AppSession s) => s.user?.role == 'branchManager';

/// Stock moving between the firm and its service centers: faulty parts and units going back,
/// replacement units and parts going out. Each transfer is confirmed by the receiving side.
class BranchTransfersScreen extends StatefulWidget {
  const BranchTransfersScreen({super.key, this.branchId, this.branchName});
  final String? branchId;
  final String? branchName;

  @override
  State<BranchTransfersScreen> createState() => _BranchTransfersScreenState();
}

class _BranchTransfersScreenState extends State<BranchTransfersScreen> {
  bool _loading = true;
  String? _error;
  String _status = 'all';
  List<Map<String, dynamic>> _transfers = [];

  AppSession get _session => context.read<AppSession>();

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final res = await _session.api.request('GET', '/api/on-site/transfers?limit=100${widget.branchId == null ? '' : '&branchId=${widget.branchId}'}');
      _transfers = normalizeItems(res.data is Map ? (res.data as Map)['transfers'] : res.data);
      _error = null;
    } catch (e) {
      _error = friendlyError(e);
    }
    if (mounted) setState(() => _loading = false);
  }

  Future<void> _compose() async {
    final sent = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => TransferComposeScreen(branchId: widget.branchId, branchName: widget.branchName)));
    if (sent == true) await _load();
  }

  @override
  Widget build(BuildContext context) {
    final branchSide = _isBranchSide(_session);
    final shown = _transfers.where((t) => _status == 'all' || '${t['status']}' == _status).toList();
    final inTransit = _transfers.where((t) => '${t['status']}' == 'in_transit').length;
    return Scaffold(
      appBar: AppHeader(
        title: 'Transfers',
        subtitle: widget.branchName ?? (branchSide ? 'Stock to and from the firm' : 'Stock to and from your service centers'),
      ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: guardWrite(context, _compose),
        icon: const Icon(PhosphorIconsRegular.plus),
        label: Text(branchSide ? 'Send to firm' : 'Send to center'),
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 2, 14, 12),
            child: FilterChips(
              options: _kStatusFilters,
              value: _status,
              labelBuilder: (o) => o == 'all' ? 'All (${_transfers.length})' : '${kTransferStatusLabels[o]}${o == 'in_transit' ? ' ($inTransit)' : ''}',
              onChanged: (v) => setState(() => _status = v),
            ),
          ),
          Expanded(
            child: _loading && _transfers.isEmpty
                ? const Center(child: CircularProgressIndicator())
                : RefreshIndicator(
                    onRefresh: _load,
                    child: shown.isEmpty
                        ? ListView(
                            physics: const AlwaysScrollableScrollPhysics(),
                            children: [
                              if (_error != null && _transfers.isEmpty)
                                ErrorRetry(message: _error!, onRetry: _load)
                              else
                                EmptyState(icon: PhosphorIconsRegular.truck, text: _transfers.isEmpty ? 'No transfers yet.' : 'No transfers in this state.'),
                            ],
                          )
                        : ListView.separated(
                            physics: const AlwaysScrollableScrollPhysics(),
                            padding: const EdgeInsets.fromLTRB(14, 0, 14, 96),
                            itemCount: shown.length,
                            separatorBuilder: (_, _) => const SizedBox(height: 9),
                            itemBuilder: (_, i) => _row(shown[i], branchSide),
                          ),
                  ),
          ),
        ],
      ),
    );
  }

  Widget _row(Map<String, dynamic> t, bool branchSide) {
    final status = '${t['status']}';
    final waitingOnMe = canReceiveTransfer(t, isBranchSide: branchSide) && (branchSide || !transferToBranch(t));
    return ScListRow(
      title: '${t['transferNo'] ?? ''}',
      monoTitle: true,
      sub: '${transferRouteText(t)} · ${transferItemsSummary(t)}',
      tag: ScTag.status(status == 'in_transit' ? 'in transit' : status),
      icon: transferToBranch(t) ? PhosphorIconsRegular.arrowFatLineDown : PhosphorIconsRegular.arrowFatLineUp,
      meta: [if ('${t['createdByName'] ?? ''}'.isNotEmpty) '${t['createdByName']}', formatDate(t['createdAt'])].join(' · '),
      flag: waitingOnMe ? 'Confirm receipt' : null,
      onTap: () => _open(t, branchSide),
    );
  }

  Future<void> _open(Map<String, dynamic> t, bool branchSide) async {
    final canReceive = canReceiveTransfer(t, isBranchSide: branchSide);
    final canCancel = canCancelTransfer(t, isBranchSide: branchSide);
    final items = t['items'] is List ? (t['items'] as List).whereType<Map>().toList() : const <Map>[];
    final action = await showScSheet<String>(
      context,
      title: '${t['transferNo']}',
      subtitle: '${transferRouteText(t)} · ${kTransferStatusLabels['${t['status']}'] ?? t['status']}',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const SectionLabel('What is in it'),
          for (final i in items)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Text(
                '${i['name']}${'${i['serialNumber'] ?? ''}'.isEmpty ? '' : ' · ${i['serialNumber']}'}'
                '${'${i['kind']}' == 'unit' ? '' : ' ×${i['quantity']}'}'
                '${'${i['condition']}' == 'faulty' ? ' (faulty)' : ''}'
                '${i['notStocked'] == true ? ' — not added to stock (already there)' : ''}',
                style: const TextStyle(fontSize: 13.5),
              ),
            ),
          const SizedBox(height: 8),
          FactCard(rows: [
            if ('${t['carrier'] ?? ''}'.isNotEmpty) FactRow(k: 'Carrier', v: '${t['carrier']}'),
            if ('${t['trackingNo'] ?? ''}'.isNotEmpty) FactRow(k: 'Tracking', v: '${t['trackingNo']}'),
            if ('${t['note'] ?? ''}'.isNotEmpty) FactRow(k: 'Note', v: '${t['note']}'),
            FactRow(k: 'Created', v: '${formatDate(t['createdAt'])}${'${t['createdByName'] ?? ''}'.isEmpty ? '' : ' · ${t['createdByName']}'}'),
            if (t['receivedAt'] != null) FactRow(k: 'Received', v: '${formatDate(t['receivedAt'])}${'${t['receivedByName'] ?? ''}'.isEmpty ? '' : ' · ${t['receivedByName']}'}'),
            if ('${t['receiveNote'] ?? ''}'.isNotEmpty) FactRow(k: 'Receipt note', v: '${t['receiveNote']}'),
            if (t['cancelledAt'] != null) FactRow(k: 'Cancelled', v: formatDate(t['cancelledAt'])),
            if ('${t['cancelReason'] ?? ''}'.isNotEmpty) FactRow(k: 'Reason', v: '${t['cancelReason']}'),
          ]),
          if (canReceive || canCancel) ...[
            const SizedBox(height: 14),
            Row(
              children: [
                if (canReceive) Expanded(child: ScButton(label: 'Mark received', icon: PhosphorIconsRegular.checkCircle, expand: true, onTap: () => Navigator.of(context).pop('receive'))),
                if (canReceive && canCancel) const SizedBox(width: 10),
                if (canCancel) Expanded(child: ScButton(label: 'Cancel transfer', kind: ScButtonKind.danger, expand: true, onTap: () => Navigator.of(context).pop('cancel'))),
              ],
            ),
          ],
        ],
      ),
    );
    if (!mounted || action == null) return;
    final id = recordId(t);
    if (action == 'receive') {
      final body = await showDynamicFormSheet(context, title: 'Mark ${t['transferNo']} received', subtitle: 'The stock moves to ${transferToBranch(t) ? (t['branchName'] ?? 'the center') : 'the firm'}.', submitLabel: 'Mark received', fields: const [
        FieldSpec('note', 'Note', multiline: true, hint: 'Anything missing or damaged?'),
      ]);
      if (body == null) return;
      if (await _session.send('POST', '/api/on-site/transfers/$id/receive', body: {if (body['note']!.isNotEmpty) 'note': body['note']}, success: 'Transfer received.')) await _load();
    } else {
      final body = await showDynamicFormSheet(context, title: 'Cancel ${t['transferNo']}', subtitle: 'The stock goes back to the sender.', submitLabel: 'Cancel transfer', fields: const [
        FieldSpec('reason', 'Reason', required: true, multiline: true),
      ]);
      if (body == null) return;
      if (await _session.send('POST', '/api/on-site/transfers/$id/cancel', body: {'reason': body['reason']}, success: 'Transfer cancelled.')) await _load();
    }
  }
}

/// Builds a new transfer. The firm picks a center, serial-numbered units from its replacement
/// stock and parts by name; a center picks faulty (or surplus) parts and units from its own shelf.
class TransferComposeScreen extends StatefulWidget {
  const TransferComposeScreen({super.key, this.branchId, this.branchName});
  final String? branchId;
  final String? branchName;

  @override
  State<TransferComposeScreen> createState() => _TransferComposeScreenState();
}

class _PartLine {
  _PartLine({required this.name, required this.quantity, this.partId, this.condition = 'good'});
  final String name;
  final int quantity;
  final String? partId;
  final String condition;
}

class _TransferComposeScreenState extends State<TransferComposeScreen> {
  bool _loading = true;
  bool _sending = false;
  String? _error;
  String? _branchId;
  String? _branchName;
  List<CenterOption> _centers = [];
  List<Map<String, dynamic>> _units = [];
  List<BranchPart> _stockParts = [];
  final Set<String> _pickedUnits = {};
  final List<_PartLine> _lines = [];
  final _find = TextEditingController();
  final _carrier = TextEditingController();
  final _tracking = TextEditingController();
  final _note = TextEditingController();

  AppSession get _session => context.read<AppSession>();
  bool get _toFirm => _isBranchSide(_session);

  @override
  void initState() {
    super.initState();
    _branchId = widget.branchId;
    _branchName = widget.branchName;
    _load();
  }

  @override
  void dispose() {
    _find.dispose();
    _carrier.dispose();
    _tracking.dispose();
    _note.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      if (_toFirm) {
        final results = await Future.wait([
          _session.api.request('GET', '/api/on-site/branch-stock/units'),
          _session.api.request('GET', '/api/on-site/branch-stock/parts'),
        ]);
        final units = results[0].data;
        final parts = results[1].data;
        _units = normalizeItems(units is Map ? units['units'] : units).where((u) => '${u['status']}' == 'faulty' || '${u['status']}' == 'available').toList();
        _stockParts = [for (final p in normalizeItems(parts is Map ? parts['parts'] : parts)) BranchPart(p)].where((p) => p.goodQty + p.faultyQty > 0).toList();
      } else {
        final results = await Future.wait([
          _session.api.request('GET', '/api/on-site/transfers/firm-stock'),
          if (_branchId == null) _session.api.request('GET', '/api/on-site/branches/options'),
        ]);
        final units = results[0].data;
        _units = normalizeItems(units is Map ? units['units'] : units);
        if (results.length > 1) _centers = centerOptionsFromResponse(results[1].data);
      }
    } catch (e) {
      _error = friendlyError(e);
    }
    if (mounted) setState(() => _loading = false);
  }

  Future<void> _pickCenter() async {
    final picked = await showDialog<CenterOption>(
      context: context,
      builder: (context) => SimpleDialog(
        backgroundColor: AppColors.surface,
        title: const Text('Send to'),
        children: [
          for (final c in _centers) SimpleDialogOption(onPressed: () => Navigator.of(context).pop(c), child: Text(c.label)),
          if (_centers.isEmpty) const Padding(padding: EdgeInsets.all(16), child: Text('No active service centers.')),
        ],
      ),
    );
    if (picked == null) return;
    setState(() {
      _branchId = picked.id;
      _branchName = picked.name;
    });
  }

  Future<void> _addPart() async {
    if (_toFirm) {
      if (_stockParts.isEmpty) {
        _session.showToast('There are no parts on your shelf to send.', error: true);
        return;
      }
      final labels = [for (final p in _stockParts) '${p.name} — ${p.goodQty} good / ${p.faultyQty} faulty'];
      final body = await showDynamicFormSheet(context, title: 'Add a part', submitLabel: 'Add', fields: [
        FieldSpec('part', 'Part', options: labels),
        const FieldSpec('condition', 'Condition', options: ['faulty', 'good']),
        const FieldSpec('quantity', 'Quantity', required: true, number: true),
      ]);
      if (body == null) return;
      final part = _stockParts[labels.indexOf(body['part']!)];
      final qty = int.tryParse(body['quantity']!) ?? 0;
      final condition = body['condition']!;
      final have = condition == 'faulty' ? part.faultyQty : part.goodQty;
      final already = _lines.where((l) => l.partId == part.id && l.condition == condition).fold<int>(0, (a, l) => a + l.quantity);
      if (qty <= 0 || qty + already > have) {
        _session.showToast(qty <= 0 ? 'Enter a quantity above zero.' : 'Only $have $condition ${part.name} on the shelf.', error: true);
        return;
      }
      setState(() => _lines.add(_PartLine(name: part.name, quantity: qty, partId: part.id, condition: condition)));
    } else {
      final body = await showDynamicFormSheet(context, title: 'Add a part', submitLabel: 'Add', fields: const [
        FieldSpec('name', 'Part name', required: true, autofocus: true),
        FieldSpec('quantity', 'Quantity', required: true, number: true),
      ]);
      if (body == null) return;
      final qty = int.tryParse(body['quantity']!) ?? 0;
      if (qty <= 0) {
        _session.showToast('Enter a quantity above zero.', error: true);
        return;
      }
      setState(() => _lines.add(_PartLine(name: body['name']!, quantity: qty)));
    }
  }

  Future<void> _send() async {
    if (!_toFirm && _branchId == null) {
      _session.showToast('Choose the service center to send to.', error: true);
      return;
    }
    if (_pickedUnits.isEmpty && _lines.isEmpty) {
      _session.showToast('Add at least one unit or part.', error: true);
      return;
    }
    setState(() => _sending = true);
    final body = <String, dynamic>{
      if (!_toFirm) 'branchId': _branchId,
      'unitIds': _pickedUnits.toList(),
      'parts': [
        for (final l in _lines)
          _toFirm ? {'partId': l.partId, 'quantity': l.quantity, 'condition': l.condition} : {'name': l.name, 'quantity': l.quantity},
      ],
      if (_carrier.text.trim().isNotEmpty) 'carrier': _carrier.text.trim(),
      if (_tracking.text.trim().isNotEmpty) 'trackingNo': _tracking.text.trim(),
      if (_note.text.trim().isNotEmpty) 'note': _note.text.trim(),
    };
    final ok = await _session.send('POST', '/api/on-site/transfers', body: body, success: _toFirm ? 'Sent to the firm. They confirm when it arrives.' : 'Sent to ${_branchName ?? 'the service center'}.');
    if (!mounted) return;
    setState(() => _sending = false);
    if (ok) Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    final q = _find.text.trim().toLowerCase();
    final shownUnits = _units.where((u) => q.isEmpty || prettyJson(u).toLowerCase().contains(q)).take(60).toList();
    return Scaffold(
      appBar: AppHeader(title: _toFirm ? 'Send to firm' : 'Send to center', subtitle: _toFirm ? 'Faulty or surplus stock' : (_branchName ?? 'Replacement units and parts')),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? ListView(children: [ErrorRetry(message: _error!, onRetry: _load)])
              : ListView(
                  padding: const EdgeInsets.fromLTRB(14, 0, 14, 40),
                  children: [
                    if (!_toFirm && widget.branchId == null) ...[
                      const SectionLabel('Send to'),
                      MenuRow(icon: PhosphorIconsRegular.buildings, label: _branchName ?? 'Choose a service center', sub: _branchName == null ? 'Tap to pick' : 'Tap to change', onTap: _pickCenter),
                      const SizedBox(height: 16),
                    ],
                    SectionLabel(_toFirm ? 'Units (${_pickedUnits.length} picked)' : 'Replacement units (${_pickedUnits.length} picked)'),
                    if (_units.isEmpty)
                      Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(_toFirm ? 'No faulty units on your shelf.' : 'No available units in the replacement stock.', style: TextStyle(fontSize: 12.5, color: AppColors.textMuted(0.55))))
                    else ...[
                      ScSearchBar(controller: _find, hint: 'Find a serial or product', onChanged: (_) => setState(() {})),
                      const SizedBox(height: 8),
                      for (final u in shownUnits)
                        CheckboxListTile(
                          dense: true,
                          contentPadding: EdgeInsets.zero,
                          controlAffinity: ListTileControlAffinity.leading,
                          value: _pickedUnits.contains(recordId(u)),
                          onChanged: (v) => setState(() => v == true ? _pickedUnits.add(recordId(u)) : _pickedUnits.remove(recordId(u))),
                          title: Text('${u['serialNumber']}', style: const TextStyle(fontSize: 13.5, fontFamily: 'Menlo', fontFamilyFallback: ['monospace'])),
                          subtitle: Text([
                            '${u['productName'] ?? ''}',
                            if ('${u['modelNo'] ?? ''}'.isNotEmpty) '${u['modelNo']}',
                            if ('${u['status']}' == 'faulty') 'faulty',
                          ].join(' · '), style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.55))),
                        ),
                      if (_units.length > shownUnits.length && q.isEmpty)
                        Padding(padding: const EdgeInsets.only(top: 4), child: Text('Showing the first ${shownUnits.length}. Search to find others.', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5)))),
                    ],
                    const SizedBox(height: 16),
                    const SectionLabel('Parts'),
                    for (var i = 0; i < _lines.length; i++)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 6),
                        child: Row(
                          children: [
                            Expanded(child: Text('${_lines[i].name} ×${_lines[i].quantity}${_toFirm ? ' (${_lines[i].condition})' : ''}', style: const TextStyle(fontSize: 13.5))),
                            ScIconButton(icon: PhosphorIconsRegular.trash, onTap: () => setState(() => _lines.removeAt(i))),
                          ],
                        ),
                      ),
                    Align(alignment: Alignment.centerLeft, child: ScButton(label: 'Add a part', icon: PhosphorIconsRegular.plus, kind: ScButtonKind.secondary, dense: true, onTap: _addPart)),
                    const SizedBox(height: 18),
                    const SectionLabel('Shipping (optional)'),
                    ScField(label: 'Carrier / courier', controller: _carrier),
                    const SizedBox(height: 10),
                    ScField(label: 'Tracking number', controller: _tracking),
                    const SizedBox(height: 10),
                    ScField(label: 'Note', controller: _note, maxLines: 2),
                    const SizedBox(height: 18),
                    ScButton(label: _sending ? 'Sending…' : (_toFirm ? 'Send to firm' : 'Send to center'), icon: PhosphorIconsRegular.truck, expand: true, onTap: _sending ? null : _send),
                  ],
                ),
    );
  }
}
