import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../core/onsite_branch.dart';
import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../../../widgets/scan_screen.dart';
import '../../../widgets/dynamic_form_sheet.dart';
import '../../shared/error_retry.dart';
import '../firm_data.dart';
import '../../../widgets/pdf_viewer_screen.dart';
import '../../shared/access_notice.dart';

class StockTab extends StatefulWidget {
  const StockTab({super.key});
  @override
  State<StockTab> createState() => _StockTabState();
}

class _StockTabState extends State<StockTab> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true;
  bool _loading = true;
  String? _stockError;
  String? _replacementError;
  List<Map<String, dynamic>> _inStock = [];
  List<Map<String, dynamic>> _sentForService = [];
  List<Map<String, dynamic>> _replacement = [];
  final _query = TextEditingController();

  /// 0 = in stock, 1 = sent out, 2 = replacement.
  int _view = 0;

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

  /// The two endpoints load and fail independently, so one failing doesn't hide
  /// the other's list (and the failing one says so instead of looking empty).
  Future<void> _load() async {
    setState(() => _loading = true);
    final d = context.read<FirmData>();
    await Future.wait([
      () async {
        try {
          final res = await d.session.api.request('GET', '/api/stock');
          final stock = res.data as Map;
          _inStock = normalizeItems(stock['inStockItems']);
          _sentForService = normalizeItems(stock['sentForServiceItems']);
          _stockError = null;
        } catch (e) {
          _stockError = friendlyError(e);
        }
      }(),
      () async {
        try {
          final res = await d.session.api.request('GET', '/api/firm-admin/replacement-stock');
          _replacement = normalizeItems(res.data);
          _replacementError = null;
        } catch (e) {
          _replacementError = friendlyError(e);
        }
      }(),
    ]);
    if (mounted) setState(() => _loading = false);
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final d = context.watch<FirmData>();
    final q = _query.text.trim().toLowerCase();
    List<Map<String, dynamic>> filter(List<Map<String, dynamic>> l) => q.isEmpty ? l : l.where((e) => prettyJson(e).toLowerCase().contains(q)).toList();

    final labels = ['In stock (${_inStock.length})', 'Sent out (${_sentForService.length})', 'Replacement (${_replacement.length})'];
    final lists = [_inStock, _sentForService, _replacement];
    final errors = [_stockError, _stockError, _replacementError];
    final shown = filter(lists[_view]);
    final error = errors[_view];

    return Scaffold(
      appBar: AppHeader(title: 'Stock', subtitle: _loading && lists.every((l) => l.isEmpty) ? null : '${_inStock.length + _sentForService.length} units tracked'),
      floatingActionButton: _view == 2 ? WriteFab(onPressed: () => _addReplacement(d), child: const Icon(PhosphorIconsRegular.plus)) : null,
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 2, 14, 0),
            child: Column(
              children: [
                ScSearchBar(
                  controller: _query,
                  hint: 'Serial number or model',
                  onScan: () async {
                    final v = await scanCode(context, title: 'Scan a serial number');
                    if (v != null && mounted) setState(() => _query.text = v);
                  },
                  onChanged: (_) => setState(() {}),
                ),
                const SizedBox(height: 10),
                FilterChips(options: labels, value: labels[_view], onChanged: (v) => setState(() => _view = labels.indexOf(v))),
                const SizedBox(height: 12),
              ],
            ),
          ),
          Expanded(
            child: _loading && lists[_view].isEmpty
                ? const Center(child: CircularProgressIndicator())
                : RefreshIndicator(
                    onRefresh: _load,
                    child: shown.isEmpty
                        ? ListView(
                            physics: const AlwaysScrollableScrollPhysics(),
                            children: [
                              if (error != null && lists[_view].isEmpty)
                                ErrorRetry(message: error, onRetry: _load)
                              else
                                EmptyState(
                                  icon: _view == 2 ? PhosphorIconsRegular.swap : PhosphorIconsRegular.package,
                                  text: q.isNotEmpty ? 'No units match' : (_view == 2 ? 'No replacement stock yet.' : 'Nothing here.'),
                                ),
                            ],
                          )
                        : ListView.separated(
                            physics: const AlwaysScrollableScrollPhysics(),
                            padding: const EdgeInsets.fromLTRB(14, 0, 14, 90),
                            itemCount: shown.length,
                            separatorBuilder: (_, _) => const SizedBox(height: 9),
                            itemBuilder: (context, i) => _view == 2 ? _replacementRow(d, shown[i]) : _stockRow(shown[i]),
                          ),
                  ),
          ),
        ],
      ),
    );
  }

  Widget _stockRow(Map<String, dynamic> item) {
    return ScListRow(
      title: '${item['serialNumber'] ?? ''}',
      monoTitle: true,
      sub: '${item['productName'] ?? ''} · ${item['model'] ?? ''}',
      tag: ScTag.status('${item['status'] ?? ''}', rma: true),
      icon: PhosphorIconsRegular.user,
      meta: '${item['requesterName'] ?? ''}',
      flag: '${item['rmaCode'] ?? ''}'.isEmpty ? null : '${item['rmaCode']}',
    );
  }

  Widget _replacementRow(FirmData d, Map<String, dynamic> item) {
    final available = item['status'] == 'available';
    final used = item['status'] == 'used' && item['directStockBillId'] != null;
    final outForRepair = item['outForRepair'] == true;
    final cycles = item['repairCycleCount'] as int?;
    final cycleNote = (cycles != null && cycles > 0) ? '$cycles repair trip${cycles == 1 ? '' : 's'}' : null;
    final atCenter = replacementAtCenterText(item);
    final meta = atCenter ??
        (used
            ? 'Bill: ${item['usedInDirectBill'] ?? '—'} · ${formatDate(item['usedAt'])}'
            : outForRepair
                ? 'Out for repair${cycleNote != null ? ' · $cycleNote' : ''}'
                : [formatDate(item['addedAt']), ?cycleNote].join(' · '));
    return ScListRow(
      title: '${item['serialNumber'] ?? ''}',
      monoTitle: true,
      sub: '${item['productName'] ?? ''}',
      tag: atCenter != null ? const ScTag('At center', bg: AppColors.neutral900, fg: AppColors.neutral300) : ScTag.status('${item['status'] ?? ''}'),
      icon: PhosphorIconsRegular.swap,
      meta: meta,
      onTap: available && !outForRepair
          ? () => _replacementMenu(d, item)
          : used
              ? () => _usedBillMenu(d, item)
              : null,
    );
  }

  Future<void> _replacementMenu(FirmData d, Map<String, dynamic> item) async {
    final action = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: AppColors.surface,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(AppRadius.lg))),
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            MenuRow(icon: PhosphorIconsRegular.receipt, label: 'Direct bill', sub: 'Sell this unit directly', onTap: () => Navigator.of(context).pop('bill')),
            const SizedBox(height: 8),
            Padding(padding: const EdgeInsets.symmetric(horizontal: 18), child: MenuRow(icon: PhosphorIconsRegular.trash, label: 'Delete', sub: 'Remove from stock', onTap: () => Navigator.of(context).pop('delete'))),
            const SizedBox(height: 12),
          ],
        ),
      ),
    );
    if (action == 'bill') await _directBill(d, item);
    if (action == 'delete') await d.send('DELETE', '/api/firm-admin/replacement-stock/${recordId(item)}', success: 'Deleted.').then((_) => _load());
  }

  Future<void> _addReplacement(FirmData d) async {
    if (d.products.isEmpty) {
      d.session.showToast('No products loaded.', error: true);
      return;
    }
    final productId = await showDialog<String>(
      context: context,
      builder: (context) => SimpleDialog(
        backgroundColor: AppColors.surface,
        title: const Text('Select product'),
        children: d.products.map((p) => SimpleDialogOption(onPressed: () => Navigator.of(context).pop(recordId(p)), child: Text('${p['name']} · ${p['modelNo'] ?? ''}'))).toList(),
      ),
    );
    if (productId == null) return;
    if (!mounted) return;
    final body = await showDynamicFormSheet(context, title: 'Add replacement stock', submitLabel: 'Add', fields: const [
      FieldSpec('serialNumbers', 'Serial numbers', required: true, multiline: true, hint: 'Separate by comma, space, or newline'),
    ]);
    if (body == null) return;
    final list = body['serialNumbers']!.split(RegExp(r'[\s,;]+')).map((e) => e.trim()).where((e) => e.isNotEmpty).toList();
    if (list.isEmpty) return;
    await d.send('POST', '/api/firm-admin/replacement-stock', body: {'productId': productId, 'serialNumbers': list}, success: 'Replacement stock added.');
    _load();
  }

  Future<void> _directBill(FirmData d, Map<String, dynamic> item) async {
    final today = DateTime.now().toIso8601String().split('T').first;
    final body = await showDynamicFormSheet(context, title: 'Direct stock bill', submitLabel: 'Generate bill', initial: {'billDate': today, 'discount': '0', 'taxPercent': '0', 'roundOff': '0', 'paymentMode': 'cash'}, fields: const [
      FieldSpec('customerName', 'Customer name', required: true),
      FieldSpec('customerPhone', 'WhatsApp number', required: true),
      FieldSpec('alternatePhone', 'Alternate phone'),
      FieldSpec('customerAddress', 'Customer address'),
      FieldSpec('customerGstNumber', 'GST number'),
      FieldSpec('billDate', 'Bill date'),
      FieldSpec('unitPrice', 'Unit price', required: true),
      FieldSpec('discount', 'Discount'),
      FieldSpec('taxPercent', 'Tax %'),
      FieldSpec('roundOff', 'Round off'),
      FieldSpec('paymentMode', 'Payment mode', options: ['cash', 'upi', 'card', 'bank_transfer', 'e_fund_transfer', 'cheque', 'credit', 'other']),
      FieldSpec('paymentReference', 'Payment reference'),
      FieldSpec('notes', 'Notes'),
    ]);
    if (body == null) return;
    await d.send('POST', '/api/firm-admin/direct-stock-bills', body: {
      ...body,
      'stockItemId': recordId(item),
      'unitPrice': num.tryParse(body['unitPrice']!) ?? 0,
      'discount': num.tryParse(body['discount']!) ?? 0,
      'taxPercent': num.tryParse(body['taxPercent']!) ?? 0,
      'roundOff': num.tryParse(body['roundOff']!) ?? 0,
    }, success: 'Bill generated.');
    _load();
  }

  Future<void> _usedBillMenu(FirmData d, Map<String, dynamic> item) async {
    final billId = '${item['directStockBillId']}';
    final invoiceUrl = item['directBillInvoiceUrl'] as String?;
    final action = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: AppColors.surface,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(AppRadius.lg))),
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (invoiceUrl != null && invoiceUrl.isNotEmpty)
              MenuRow(icon: PhosphorIconsRegular.filePdf, label: 'View invoice', sub: 'Open the bill PDF', onTap: () => Navigator.of(context).pop('invoice')),
            MenuRow(icon: PhosphorIconsRegular.notePencil, label: 'Edit bill', sub: 'Update billing details', onTap: () => Navigator.of(context).pop('edit')),
            Padding(padding: const EdgeInsets.symmetric(horizontal: 18), child: MenuRow(icon: PhosphorIconsRegular.trash, label: 'Delete bill', sub: 'Restores this item to available', onTap: () => Navigator.of(context).pop('delete'))),
            const SizedBox(height: 12),
          ],
        ),
      ),
    );
    if (!mounted) return;
    if (action == 'invoice' && invoiceUrl != null) await openDocument(context, invoiceUrl, title: 'Invoice');
    if (action == 'edit') await _editDirectBill(d, billId);
    if (action == 'delete') {
      if (!mounted) return;
      final ok = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          backgroundColor: AppColors.surface,
          title: const Text('Delete this bill?'),
          content: const Text('The stock item will be restored to available.'),
          actions: [
            TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('Cancel')),
            TextButton(onPressed: () => Navigator.of(context).pop(true), child: const Text('Delete')),
          ],
        ),
      );
      if (ok == true) {
        await d.send('DELETE', '/api/firm-admin/direct-stock-bills/$billId', success: 'Bill deleted and stock item restored.');
        _load();
      }
    }
  }

  Future<void> _editDirectBill(FirmData d, String billId) async {
    Map<String, dynamic> bill;
    try {
      final res = await d.session.api.request('GET', '/api/firm-admin/direct-stock-bills/$billId');
      bill = Map<String, dynamic>.from(res.data as Map);
    } catch (e) {
      d.session.showToast(friendlyError(e), error: true);
      return;
    }
    if (!mounted) return;
    final body = await showDynamicFormSheet(context, title: 'Edit direct stock bill', subtitle: '${bill['billNumber'] ?? ''}', submitLabel: 'Save & regenerate PDF', initial: {
      'customerName': '${bill['customerName'] ?? ''}',
      'customerPhone': '${bill['customerPhone'] ?? ''}',
      'alternatePhone': '${bill['alternatePhone'] ?? ''}',
      'customerAddress': '${bill['customerAddress'] ?? ''}',
      'customerGstNumber': '${bill['customerGstNumber'] ?? ''}',
      'billDate': '${bill['billDate'] ?? ''}',
      'unitPrice': '${bill['unitPrice'] ?? ''}',
      'discount': '${bill['discount'] ?? 0}',
      'taxPercent': '${bill['taxPercent'] ?? 0}',
      'roundOff': '${bill['roundOff'] ?? 0}',
      'paymentMode': '${bill['paymentMode'] ?? 'cash'}',
      'paymentReference': '${bill['paymentReference'] ?? ''}',
      'notes': '${bill['notes'] ?? ''}',
    }, fields: const [
      FieldSpec('customerName', 'Customer name', required: true),
      FieldSpec('customerPhone', 'WhatsApp number', required: true),
      FieldSpec('alternatePhone', 'Alternate phone'),
      FieldSpec('customerAddress', 'Customer address'),
      FieldSpec('customerGstNumber', 'GST number'),
      FieldSpec('billDate', 'Bill date'),
      FieldSpec('unitPrice', 'Unit price', required: true),
      FieldSpec('discount', 'Discount'),
      FieldSpec('taxPercent', 'Tax %'),
      FieldSpec('roundOff', 'Round off'),
      FieldSpec('paymentMode', 'Payment mode', options: ['cash', 'upi', 'card', 'bank_transfer', 'e_fund_transfer', 'cheque', 'credit', 'other']),
      FieldSpec('paymentReference', 'Payment reference'),
      FieldSpec('notes', 'Notes'),
    ]);
    if (body == null) return;
    await d.send('PUT', '/api/firm-admin/direct-stock-bills/$billId', body: {
      ...body,
      'unitPrice': num.tryParse(body['unitPrice']!) ?? 0,
      'discount': num.tryParse(body['discount']!) ?? 0,
      'taxPercent': num.tryParse(body['taxPercent']!) ?? 0,
      'roundOff': num.tryParse(body['roundOff']!) ?? 0,
    }, success: 'Bill updated.');
    _load();
  }
}
