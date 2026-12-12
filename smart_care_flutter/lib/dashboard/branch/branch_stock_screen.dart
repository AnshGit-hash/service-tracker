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
import 'branch_transfers_screen.dart';
import '../shared/access_notice.dart';

const _kViews = ['Parts', 'Units', 'History'];
const _kUnitFilters = ['all', 'available', 'faulty', 'used', 'returned'];

/// One on-site service center's shelf: spare parts (good and faulty counts), serial-numbered
/// units (replacement units and dead units waiting to go back), and the trail of every change.
/// A center's manager sees their own; firm staff pass [branchId] to look at a center's.
class BranchStockScreen extends StatefulWidget {
  const BranchStockScreen({super.key, this.branchId, this.branchName});
  final String? branchId;
  final String? branchName;

  @override
  State<BranchStockScreen> createState() => _BranchStockScreenState();
}

class _BranchStockScreenState extends State<BranchStockScreen> {
  bool _loading = true;
  String _view = _kViews.first;
  String _unitFilter = 'all';
  final _query = TextEditingController();
  final Map<String, String> _errors = {};
  List<BranchPart> _parts = [];
  List<Map<String, dynamic>> _units = [];
  List<Map<String, dynamic>> _movements = [];

  AppSession get _session => context.read<AppSession>();

  /// `?branchId=…` for firm staff, nothing for the center's own manager.
  String _scope([String joiner = '?']) => widget.branchId == null ? '' : '${joiner}branchId=${widget.branchId}';
  Map<String, dynamic> get _scopeBody => widget.branchId == null ? {} : {'branchId': widget.branchId};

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
    Future<void> section(String key, String path, void Function(dynamic data) assign) async {
      try {
        final res = await _session.api.request('GET', path);
        assign(res.data);
        _errors.remove(key);
      } catch (e) {
        _errors[key] = friendlyError(e);
      }
    }

    await Future.wait([
      section('Parts', '/api/on-site/branch-stock/parts${_scope()}', (d) => _parts = [for (final p in normalizeItems(d is Map ? d['parts'] : d)) BranchPart(p)]),
      section('Units', '/api/on-site/branch-stock/units${_scope()}', (d) => _units = normalizeItems(d is Map ? d['units'] : d)),
      section('History', '/api/on-site/branch-stock/movements?limit=100${_scope('&')}', (d) => _movements = normalizeItems(d is Map ? d['movements'] : d)),
    ]);
    if (mounted) setState(() => _loading = false);
  }

  Future<void> _run(Future<bool> Function() action) async {
    if (await action()) await _load();
  }

  @override
  Widget build(BuildContext context) {
    final q = _query.text.trim().toLowerCase();
    final error = _errors[_view];
    final List<Widget> rows;
    final String emptyText;
    final IconData emptyIcon;
    switch (_view) {
      case 'Parts':
        final shown = _parts.where((p) => q.isEmpty || '${p.name} ${p.sku ?? ''}'.toLowerCase().contains(q)).toList();
        rows = [for (final p in shown) _partRow(p)];
        emptyText = q.isNotEmpty ? 'No parts match' : 'No parts on the shelf yet. Add the parts you keep, or receive a transfer from the firm.';
        emptyIcon = PhosphorIconsRegular.package;
      case 'Units':
        final shown = _units.where((u) => (_unitFilter == 'all' || '${u['status']}' == _unitFilter) && (q.isEmpty || prettyJson(u).toLowerCase().contains(q))).toList();
        rows = [for (final u in shown) _unitRow(u)];
        emptyText = q.isNotEmpty || _unitFilter != 'all' ? 'No units match' : 'No serial-numbered units here yet.';
        emptyIcon = PhosphorIconsRegular.cube;
      default:
        final shown = _movements.where((m) => q.isEmpty || prettyJson(m).toLowerCase().contains(q)).toList();
        rows = [for (final m in shown) _movementRow(m)];
        emptyText = q.isNotEmpty ? 'Nothing matches' : 'No stock changes yet.';
        emptyIcon = PhosphorIconsRegular.clockCounterClockwise;
    }

    return Scaffold(
      appBar: AppHeader(
        title: widget.branchName ?? 'Service center stock',
        subtitle: widget.branchName == null ? 'Parts, units and history' : 'Stock · parts, units and history',
        actions: [
          ScIconButton(
            icon: PhosphorIconsRegular.truck,
            onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => BranchTransfersScreen(branchId: widget.branchId, branchName: widget.branchName))),
          ),
        ],
      ),
      floatingActionButton: _view == 'History'
          ? null
          : WriteFab(onPressed: _view == 'Parts' ? _addPart : _addUnit, child: const Icon(PhosphorIconsRegular.plus)),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 2, 14, 0),
            child: Column(
              children: [
                ScSearchBar(controller: _query, hint: _view == 'Parts' ? 'Part name or SKU' : 'Search', onChanged: (_) => setState(() {})),
                const SizedBox(height: 10),
                FilterChips(options: _kViews, value: _view, onChanged: (v) => setState(() => _view = v)),
                if (_view == 'Units') ...[
                  const SizedBox(height: 8),
                  FilterChips(options: _kUnitFilters, value: _unitFilter, labelBuilder: (o) => o == 'all' ? 'All' : (kBranchUnitStatusLabels[o] ?? o), onChanged: (v) => setState(() => _unitFilter = v)),
                ],
                const SizedBox(height: 12),
              ],
            ),
          ),
          Expanded(
            child: _loading && rows.isEmpty
                ? const Center(child: CircularProgressIndicator())
                : RefreshIndicator(
                    onRefresh: _load,
                    child: rows.isEmpty
                        ? ListView(
                            physics: const AlwaysScrollableScrollPhysics(),
                            children: [
                              if (error != null) ErrorRetry(message: error, onRetry: _load) else EmptyState(icon: emptyIcon, text: emptyText),
                            ],
                          )
                        : ListView.separated(
                            physics: const AlwaysScrollableScrollPhysics(),
                            padding: const EdgeInsets.fromLTRB(14, 0, 14, 90),
                            itemCount: rows.length,
                            separatorBuilder: (_, _) => const SizedBox(height: 9),
                            itemBuilder: (_, i) => rows[i],
                          ),
                  ),
          ),
        ],
      ),
    );
  }

  // ---- rows ----

  Widget _partRow(BranchPart p) {
    return ScListRow(
      title: p.name,
      sub: p.sku != null ? 'SKU ${p.sku}' : 'Spare part',
      tag: p.lowStock ? const ScTag('Low stock', bg: AppColors.dangerGround, fg: AppColors.dangerText) : ScTag('${p.goodQty} good'),
      icon: PhosphorIconsRegular.package,
      meta: '${p.goodQty} good · ${p.faultyQty} faulty',
      flag: p.faultyQty > 0 ? '${p.faultyQty} to return' : null,
      onTap: () => _partMenu(p),
    );
  }

  Widget _unitRow(Map<String, dynamic> u) {
    final status = '${u['status']}';
    final note = branchUnitNote(u);
    return ScListRow(
      title: '${u['serialNumber'] ?? ''}',
      monoTitle: true,
      sub: '${u['productName'] ?? ''}${'${u['modelNo'] ?? ''}'.isEmpty ? '' : ' · ${u['modelNo']}'}',
      tag: status == 'faulty'
          ? const ScTag('Faulty', bg: AppColors.dangerGround, fg: AppColors.dangerText)
          : ScTag(kBranchUnitStatusLabels[status] ?? status),
      icon: PhosphorIconsRegular.cube,
      meta: note ?? 'Added ${formatDate(u['addedAt'])}',
      onTap: status == 'available' ? () => _unitMenu(u) : null,
    );
  }

  Widget _movementRow(Map<String, dynamic> m) {
    final serial = '${m['serialNumber'] ?? ''}';
    final ticket = '${m['ticketId'] ?? ''}';
    final by = '${m['byName'] ?? ''}';
    return ScListRow(
      title: '${m['name'] ?? ''}${serial.isEmpty ? '' : ' · $serial'}',
      sub: '${movementDeltaText(m)}${'${m['note'] ?? ''}'.isEmpty ? '' : ' · ${m['note']}'}',
      tag: ScTag(movementTypeLabel(m['type'])),
      icon: PhosphorIconsRegular.clockCounterClockwise,
      meta: [if (by.isNotEmpty) by, formatDate(m['createdAt'])].join(' · '),
      flag: ticket.isEmpty ? null : ticket,
    );
  }

  // ---- parts ----

  Future<void> _addPart() async {
    final body = await showDynamicFormSheet(context, title: 'Add a part', subtitle: 'Stock you bought or got locally. Parts from the firm arrive through a transfer.', submitLabel: 'Add', fields: const [
      FieldSpec('name', 'Part name', required: true, autofocus: true),
      FieldSpec('goodQty', 'Good quantity', number: true, hint: '0'),
      FieldSpec('faultyQty', 'Faulty quantity', number: true, hint: '0'),
      FieldSpec('sku', 'SKU / part number'),
      FieldSpec('lowStockAt', 'Warn when good stock is at or below', number: true),
      FieldSpec('note', 'Note'),
    ]);
    if (body == null) return;
    await _run(() => _session.send('POST', '/api/on-site/branch-stock/parts', body: {
          ..._scopeBody,
          'name': body['name'],
          if (body['goodQty']!.isNotEmpty) 'goodQty': int.tryParse(body['goodQty']!) ?? -1,
          if (body['faultyQty']!.isNotEmpty) 'faultyQty': int.tryParse(body['faultyQty']!) ?? -1,
          if (body['sku']!.isNotEmpty) 'sku': body['sku'],
          if (body['lowStockAt']!.isNotEmpty) 'lowStockAt': int.tryParse(body['lowStockAt']!) ?? -1,
          if (body['note']!.isNotEmpty) 'note': body['note'],
        }, success: 'Part added.'));
  }

  Future<void> _partMenu(BranchPart p) async {
    final action = await showScSheet<String>(
      context,
      title: p.name,
      subtitle: '${p.goodQty} good · ${p.faultyQty} faulty',
      child: Column(
        children: [
          MenuRow(icon: PhosphorIconsRegular.arrowsLeftRight, label: 'Adjust stock', sub: 'Stock count, breakage, a faulty find', onTap: () => Navigator.of(context).pop('adjust')),
          const SizedBox(height: 8),
          MenuRow(icon: PhosphorIconsRegular.notePencil, label: 'Edit SKU and low-stock level', sub: 'Get warned before the shelf runs out', onTap: () => Navigator.of(context).pop('edit')),
          const SizedBox(height: 8),
          MenuRow(icon: PhosphorIconsRegular.trash, label: 'Remove part', sub: 'Only when nothing is left on the shelf', onTap: () => Navigator.of(context).pop('delete')),
        ],
      ),
    );
    if (!mounted || action == null) return;
    switch (action) {
      case 'adjust':
        await _adjust(p);
      case 'edit':
        final body = await showDynamicFormSheet(context, title: 'Edit ${p.name}', fields: const [
          FieldSpec('sku', 'SKU / part number'),
          FieldSpec('lowStockAt', 'Warn when good stock is at or below', number: true),
        ], initial: {'sku': p.sku ?? '', 'lowStockAt': p.lowStockAt > 0 ? '${p.lowStockAt}' : ''});
        if (body == null) return;
        await _run(() => _session.send('PATCH', '/api/on-site/branch-stock/parts/${p.id}', body: {
              ..._scopeBody,
              'sku': body['sku'],
              if (body['lowStockAt']!.isNotEmpty) 'lowStockAt': int.tryParse(body['lowStockAt']!) ?? -1,
            }, success: 'Part updated.'));
      case 'delete':
        if (!await _confirm('Remove ${p.name}?', 'It leaves this list. Its history stays.')) return;
        await _run(() => _session.send('DELETE', '/api/on-site/branch-stock/parts/${p.id}${_scope()}', success: 'Part removed.'));
    }
  }

  static const _adjustKinds = ['Found / bought more good', 'Remove good (lost, broken)', 'Found / collected more faulty', 'Remove faulty (scrapped)', 'Mark some good as faulty'];

  Future<void> _adjust(BranchPart p) async {
    final body = await showDynamicFormSheet(context, title: 'Adjust ${p.name}', subtitle: '${p.goodQty} good · ${p.faultyQty} faulty now', submitLabel: 'Adjust', fields: const [
      FieldSpec('kind', 'What changed', options: _adjustKinds),
      FieldSpec('qty', 'Quantity', required: true, number: true),
      FieldSpec('note', 'Reason', required: true, hint: 'Shows in the stock history'),
    ]);
    if (body == null) return;
    final qty = int.tryParse(body['qty']!) ?? 0;
    if (qty <= 0) {
      _session.showToast('Enter a quantity above zero.', error: true);
      return;
    }
    final (good, faulty) = switch (_adjustKinds.indexOf(body['kind']!)) {
      0 => (qty, 0),
      1 => (-qty, 0),
      2 => (0, qty),
      3 => (0, -qty),
      _ => (-qty, qty),
    };
    await _run(() => _session.send('POST', '/api/on-site/branch-stock/parts/${p.id}/adjust', body: {
          ..._scopeBody,
          if (good != 0) 'goodDelta': good,
          if (faulty != 0) 'faultyDelta': faulty,
          'note': body['note'],
        }, success: 'Stock adjusted.'));
  }

  // ---- units ----

  Future<void> _addUnit() async {
    final body = await showDynamicFormSheet(context, title: 'Add a unit', subtitle: 'A replacement unit this center holds, by serial number.', submitLabel: 'Add', fields: const [
      FieldSpec('productName', 'Product', required: true, autofocus: true),
      FieldSpec('serialNumber', 'Serial number', required: true),
      FieldSpec('modelNo', 'Model'),
      FieldSpec('companyName', 'Company'),
    ]);
    if (body == null) return;
    await _run(() => _session.send('POST', '/api/on-site/branch-stock/units', body: {..._scopeBody, ...body}, success: 'Unit added.'));
  }

  Future<void> _unitMenu(Map<String, dynamic> u) async {
    final action = await showScSheet<String>(
      context,
      title: '${u['serialNumber']}',
      subtitle: '${u['productName'] ?? ''}',
      child: MenuRow(icon: PhosphorIconsRegular.trash, label: 'Remove unit', sub: 'For a unit entered by mistake', onTap: () => Navigator.of(context).pop('delete')),
    );
    if (!mounted || action != 'delete') return;
    if (!await _confirm('Remove ${u['serialNumber']}?', 'Only do this for a unit that was entered by mistake.')) return;
    await _run(() => _session.send('DELETE', '/api/on-site/branch-stock/units/${recordId(u)}${_scope()}', success: 'Unit removed.'));
  }

  Future<bool> _confirm(String title, String message) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        backgroundColor: AppColors.surface,
        title: Text(title),
        content: Text(message),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('Cancel')),
          TextButton(onPressed: () => Navigator.of(context).pop(true), child: const Text('Remove', style: TextStyle(color: AppColors.dangerText))),
        ],
      ),
    );
    return ok == true;
  }
}
