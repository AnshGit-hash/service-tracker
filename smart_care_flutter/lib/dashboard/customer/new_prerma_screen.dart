import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/helpers.dart';
import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';

class _DraftItem {
  _DraftItem();
  final sn = TextEditingController();
  final prob = TextEditingController();
  bool inWarranty = true;
}

class _DraftProduct {
  _DraftProduct();
  final name = TextEditingController();
  final model = TextEditingController();
  final company = TextEditingController();
  final items = <_DraftItem>[_DraftItem()];
}

/// Mirrors `ProductRequestDialog`'s pre-RMA mode: firm picker + repeatable
/// products → repeatable serial-numbered items, all manual entry (the
/// original never loads a product catalog for this mode — see
/// CURRENT_ARCHITECTURE.md §3). POSTs to
/// `/api/customer/pre-service-requests` — see API_REFERENCE.md `customer`.
class NewPreRmaScreen extends StatefulWidget {
  const NewPreRmaScreen({super.key});
  @override
  State<NewPreRmaScreen> createState() => _NewPreRmaScreenState();
}

class _NewPreRmaScreenState extends State<NewPreRmaScreen> {
  bool _loadingFirms = true;
  List<Map<String, dynamic>> _firms = [];
  String? _selectedFirmId;
  final _products = <_DraftProduct>[_DraftProduct()];
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _loadFirms();
  }

  Future<void> _loadFirms() async {
    final session = context.read<AppSession>();
    final api = session.api;
    try {
      final res = await api.request('GET', '/api/public/firms');
      final firms = normalizeItems(res.data);
      setState(() => _firms = firms);
      // A lifetime server has exactly one firm: no picker, it is chosen for the customer.
      if (session.isSingleFirm && firms.isNotEmpty) {
        _selectedFirmId = '${firms.first['_id'] ?? firms.first['id']}';
      }
    } catch (_) {
      // Degrade to manual firm-id entry — matches the original's silent
      // catch-and-fall-back-to-manual-entry pattern for lookup calls.
    } finally {
      if (mounted) setState(() => _loadingFirms = false);
    }
  }

  Future<void> _submit() async {
    if (_selectedFirmId == null) {
      final single = context.read<AppSession>().isSingleFirm;
      context.read<AppSession>().showToast(single ? "Couldn't reach the company. Check your connection and try again." : 'Pick which firm this is for.', error: true);
      if (single && !_loadingFirms) {
        setState(() => _loadingFirms = true);
        _loadFirms();
      }
      return;
    }
    final servicedProducts = <Map<String, dynamic>>[];
    for (final p in _products) {
      final items = p.items
          .where((it) => it.sn.text.trim().isNotEmpty || it.prob.text.trim().isNotEmpty)
          .map((it) => {
                'serialNumber': it.sn.text.trim(),
                'problemDescription': it.prob.text.trim(),
                'inWarranty': it.inWarranty,
              })
          .toList();
      if (p.name.text.trim().isEmpty && items.isEmpty) continue;
      servicedProducts.add({
        'productName': p.name.text.trim(),
        'modelNo': p.model.text.trim(),
        'companyName': p.company.text.trim(),
        'quantity': items.length,
        'items': items,
      });
    }
    if (servicedProducts.isEmpty) {
      context.read<AppSession>().showToast('Add at least one product.', error: true);
      return;
    }
    setState(() => _submitting = true);
    final session = context.read<AppSession>();
    try {
      final res = await session.api.request('POST', '/api/customer/pre-service-requests', body: {
        'firmId': _selectedFirmId,
        'servicedProducts': servicedProducts,
      });
      final data = res.data as Map<String, dynamic>;
      if (mounted) {
        session.showToast('${data['preRmaCode'] ?? 'Pre-RMA'} raised · ${data['expiresIn'] ?? 'valid for 5 days'}');
        Navigator.of(context).pop(true);
      }
    } catch (e) {
      session.showToast(friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final singleFirm = context.watch<AppSession>().isSingleFirm;
    return Scaffold(
      appBar: const AppHeader(title: 'New pre-RMA', subtitle: "We'll give you a code for the counter"),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
        children: [
          const InfoBanner(
            icon: PhosphorIconsRegular.qrCode,
            text: "Raise the details now and get a code. Show it at the counter and staff can pull this up without re-typing anything.",
          ),
          // Single-firm: the one firm is chosen automatically, so there is nothing to pick.
          if (!singleFirm) ...[
            const SizedBox(height: 18),
            const SectionLabel('Service centre'),
            if (_loadingFirms)
              const Padding(padding: EdgeInsets.symmetric(vertical: 8), child: LinearProgressIndicator())
            else if (_firms.isEmpty)
              EmptyState(icon: PhosphorIconsRegular.buildings, text: "Couldn't load the firm list — check your connection.", padding: const EdgeInsets.symmetric(vertical: 12))
            else
              ..._firms.map((f) {
                final id = '${f['_id'] ?? f['id']}';
                return Padding(
                  padding: const EdgeInsets.only(bottom: 7),
                  child: RadioRow(label: '${f['name']}${f['address'] != null ? ' — ${f['address']}' : ''}', selected: _selectedFirmId == id, onTap: () => setState(() => _selectedFirmId = id)),
                );
              }),
          ],
          const SizedBox(height: 18),
          const SectionLabel('Products'),
          ...List.generate(_products.length, (i) => _productBlock(_products[i], i)),
          const SizedBox(height: 8),
          ScButton(
            label: 'Add another product',
            icon: PhosphorIconsRegular.plusCircle,
            kind: ScButtonKind.secondary,
            expand: true,
            onTap: () => setState(() => _products.add(_DraftProduct())),
          ),
          const SizedBox(height: 20),
          ScButton(label: _submitting ? 'Raising…' : 'Raise the pre-RMA', expand: true, onTap: _submitting ? null : _submit),
        ],
      ),
    );
  }

  Widget _productBlock(_DraftProduct p, int index) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(children: [
              Expanded(child: Text('Product ${index + 1}', style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w500))),
              if (_products.length > 1)
                IconButton(
                  visualDensity: VisualDensity.compact,
                  icon: const Icon(PhosphorIconsRegular.trash, size: 17, color: AppColors.dangerText),
                  onPressed: () => setState(() => _products.removeAt(index)),
                ),
            ]),
            ScField(label: 'Product name', controller: p.name, hint: 'e.g. Hikvision DS-2CD1043G0'),
            const SizedBox(height: 10),
            Row(children: [
              Expanded(child: ScField(label: 'Model no.', controller: p.model, hint: 'Optional')),
              const SizedBox(width: 9),
              Expanded(child: ScField(label: 'Brand', controller: p.company, hint: 'Optional')),
            ]),
            const SizedBox(height: 12),
            const SectionLabel('Serial numbers', padding: EdgeInsets.only(bottom: 6)),
            ...List.generate(p.items.length, (j) => _itemRow(p, j)),
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: TextButton.icon(
                onPressed: () => setState(() => p.items.add(_DraftItem())),
                icon: const Icon(PhosphorIconsRegular.plusCircle, size: 15, color: AppColors.accent),
                label: const Text('Add unit', style: TextStyle(fontSize: 12, color: AppColors.accent)),
                style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _itemRow(_DraftProduct p, int j) {
    final it = p.items[j];
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Expanded(child: ScField(label: 'Serial number', controller: it.sn, hint: 'C1148829371', monospace: true, scan: true)),
            if (p.items.length > 1)
              IconButton(
                visualDensity: VisualDensity.compact,
                icon: const Icon(PhosphorIconsRegular.trash, size: 15, color: AppColors.dangerText),
                onPressed: () => setState(() => p.items.removeAt(j)),
              ),
          ]),
          const SizedBox(height: 8),
          ScField(label: 'Fault description', controller: it.prob, hint: 'Night vision flickering', maxLines: 2),
          const SizedBox(height: 8),
          Row(children: [
            _warrChip('In warranty', it.inWarranty, () => setState(() => it.inWarranty = true)),
            const SizedBox(width: 8),
            _warrChip('Out of warranty', !it.inWarranty, () => setState(() => it.inWarranty = false)),
          ]),
        ],
      ),
    );
  }

  Widget _warrChip(String label, bool selected, VoidCallback onTap) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(20),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
          decoration: BoxDecoration(border: Border.all(color: selected ? AppColors.accent : AppColors.divider), borderRadius: BorderRadius.circular(20)),
          child: Text(label, style: TextStyle(fontSize: 11, color: selected ? AppColors.accent : AppColors.textMuted(0.6))),
        ),
      ),
    );
  }
}
