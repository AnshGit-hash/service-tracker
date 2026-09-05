import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../../../widgets/dynamic_form_sheet.dart';
import '../firm_data.dart';

class StockTab extends StatefulWidget {
  const StockTab({super.key});
  @override
  State<StockTab> createState() => _StockTabState();
}

class _StockTabState extends State<StockTab> with AutomaticKeepAliveClientMixin, SingleTickerProviderStateMixin {
  @override
  bool get wantKeepAlive => true;
  late final _tabs = TabController(length: 3, vsync: this);
  bool _loading = true;
  List<Map<String, dynamic>> _inStock = [];
  List<Map<String, dynamic>> _sentForService = [];
  List<Map<String, dynamic>> _replacement = [];
  final _query = TextEditingController();

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final d = context.read<FirmData>();
    try {
      final results = await Future.wait([
        d.session.api.request('GET', '/api/stock'),
        d.session.api.request('GET', '/api/firm-admin/replacement-stock'),
      ]);
      final stock = results[0].data as Map;
      setState(() {
        _inStock = normalizeItems(stock['inStockItems']);
        _sentForService = normalizeItems(stock['sentForServiceItems']);
        _replacement = normalizeItems(results[1].data);
      });
    } catch (e) {
      d.session.showToast(e.toString(), error: true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final d = context.watch<FirmData>();
    final q = _query.text.trim().toLowerCase();
    List<Map<String, dynamic>> filter(List<Map<String, dynamic>> l) => q.isEmpty ? l : l.where((e) => prettyJson(e).toLowerCase().contains(q)).toList();

    return Scaffold(
      appBar: const AppHeader(title: 'Stock'),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 10, 14, 0),
            child: ScSearchBar(controller: _query, hint: 'Search serial or model', onChanged: (_) => setState(() {})),
          ),
          TabBar(
            controller: _tabs,
            labelColor: AppColors.accent,
            unselectedLabelColor: AppColors.textMuted(0.5),
            indicatorColor: AppColors.accent,
            tabs: [Tab(text: 'In stock (${_inStock.length})'), Tab(text: 'Sent out (${_sentForService.length})'), Tab(text: 'Replacement (${_replacement.length})')],
          ),
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : TabBarView(
                    controller: _tabs,
                    children: [
                      _stockList(filter(_inStock)),
                      _stockList(filter(_sentForService)),
                      _replacementList(d, filter(_replacement)),
                    ],
                  ),
          ),
        ],
      ),
    );
  }

  Widget _stockList(List<Map<String, dynamic>> items) {
    if (items.isEmpty) return const EmptyState(icon: PhosphorIconsRegular.package, text: 'Nothing here.');
    return ListView.separated(
      padding: const EdgeInsets.fromLTRB(14, 10, 14, 90),
      itemCount: items.length,
      separatorBuilder: (_, _) => const SizedBox(height: 9),
      itemBuilder: (context, i) {
        final item = items[i];
        return ScListRow(
          title: '${item['serialNumber'] ?? ''}',
          sub: '${item['productName'] ?? ''} · ${item['model'] ?? ''}',
          tag: ScTag.status('${item['status'] ?? ''}'),
          icon: PhosphorIconsRegular.clipboardText,
          meta: '${item['requesterName'] ?? ''} · ${item['rmaCode'] ?? ''}',
        );
      },
    );
  }

  Widget _replacementList(FirmData d, List<Map<String, dynamic>> items) {
    return Scaffold(
      backgroundColor: Colors.transparent,
      floatingActionButton: FloatingActionButton(
        backgroundColor: AppColors.accent,
        foregroundColor: Colors.white,
        onPressed: () => _addReplacement(d),
        child: const Icon(PhosphorIconsRegular.plus),
      ),
      body: items.isEmpty
          ? const EmptyState(icon: PhosphorIconsRegular.swap, text: 'No replacement stock yet.')
          : ListView.separated(
              padding: const EdgeInsets.fromLTRB(14, 10, 14, 90),
              itemCount: items.length,
              separatorBuilder: (_, _) => const SizedBox(height: 9),
              itemBuilder: (context, i) {
                final item = items[i];
                final available = item['status'] == 'available';
                final used = item['status'] == 'used' && item['directStockBillId'] != null;
                return ScListRow(
                  title: '${item['serialNumber'] ?? ''}',
                  sub: '${item['productName'] ?? ''}',
                  tag: ScTag.status('${item['status'] ?? ''}'),
                  icon: PhosphorIconsRegular.swap,
                  meta: used ? 'Bill: ${item['usedInDirectBill'] ?? '—'} · ${formatDate(item['usedAt'])}' : formatDate(item['addedAt']),
                  onTap: available
                      ? () => _replacementMenu(d, item)
                      : used
                          ? () => _usedBillMenu(d, item)
                          : null,
                );
              },
            ),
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
    if (action == 'invoice' && invoiceUrl != null) await openExternalUrl(context, invoiceUrl);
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
      d.session.showToast(e.toString(), error: true);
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
