import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../../../widgets/dynamic_form_sheet.dart';
import '../firm_data.dart';
import '../../shared/access_notice.dart';

class ProductsTab extends StatefulWidget {
  const ProductsTab({super.key});
  @override
  State<ProductsTab> createState() => _ProductsTabState();
}

class _ProductsTabState extends State<ProductsTab> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true;
  final _query = TextEditingController();

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final d = context.watch<FirmData>();
    final q = _query.text.trim().toLowerCase();
    final list = q.isEmpty ? d.products : d.products.where((p) => prettyJson(p).toLowerCase().contains(q)).toList();

    return Scaffold(
      appBar: AppHeader(title: 'Products', subtitle: '${d.products.length} models'),
      floatingActionButton: WriteFab(
        onPressed: () => _create(d),
        child: const Icon(PhosphorIconsRegular.plus),
      ),
      body: Padding(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 0),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ScSearchBar(controller: _query, hint: 'Search products', onChanged: (_) => setState(() {})),
            const SizedBox(height: 12),
            Expanded(
              child: list.isEmpty
                  ? EmptyState(icon: PhosphorIconsRegular.package, text: d.products.isEmpty ? 'No products yet.' : 'No products match.')
                  : ListView.separated(
                      padding: const EdgeInsets.only(bottom: 90),
                      itemCount: list.length,
                      separatorBuilder: (_, _) => const SizedBox(height: 9),
                      itemBuilder: (context, i) {
                        final p = list[i];
                        return ScListRow(
                          title: '${p['name'] ?? ''}',
                          sub: '${p['modelNo'] ?? ''} · ${p['companyName'] ?? ''}',
                          tag: ScTag(formatRupees(p['serviceCharge'] ?? 0), small: true),
                          icon: PhosphorIconsRegular.tag,
                          meta: '${p['category'] ?? ''}',
                          onTap: () => _edit(d, p),
                        );
                      },
                    ),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _create(FirmData d) async {
    final companyId = await showDialog<String>(
      context: context,
      builder: (context) => SimpleDialog(
        backgroundColor: AppColors.surface,
        title: const Text('Company'),
        children: [
          ...d.companies.map((c) => SimpleDialogOption(onPressed: () => Navigator.of(context).pop(recordId(c)), child: Text('${c['name']}'))),
          SimpleDialogOption(onPressed: () => Navigator.of(context).pop('__new__'), child: const Text('+ Add a new company', style: TextStyle(color: AppColors.accent))),
        ],
      ),
    );
    if (companyId == null || !mounted) return;
    if (companyId == '__new__') {
      await _createWithNewCompany(d);
      return;
    }
    final body = await showDynamicFormSheet(context, title: 'Add product', submitLabel: 'Add', initial: const {'warranty': '12'}, fields: const [
      FieldSpec('name', 'Product name', required: true),
      FieldSpec('modelNo', 'Model no.', required: true),
      FieldSpec('category', 'Category', required: true),
      FieldSpec('warranty', 'Warranty months'),
      FieldSpec('serviceCharge', 'Default service charge (₹)'),
    ]);
    if (body == null) return;
    await d.send('POST', '/api/firm-admin/products', body: {...body, 'companyId': companyId, 'warranty': num.tryParse(body['warranty'] ?? '') ?? 0, 'serviceCharge': num.tryParse(body['serviceCharge'] ?? '') ?? 0}, success: 'Product added.', reloadKeys: ['products']);
  }

  Future<void> _createWithNewCompany(FirmData d) async {
    final body = await showDynamicFormSheet(context, title: 'Add product with a new company', submitLabel: 'Create', initial: const {'warranty': '12'}, fields: const [
      FieldSpec('productName', 'Product name', required: true),
      FieldSpec('modelNo', 'Model no.', required: true),
      FieldSpec('category', 'Category', required: true),
      FieldSpec('warranty', 'Warranty months'),
      FieldSpec('serviceCharge', 'Default service charge (₹)'),
      FieldSpec('companyName', 'Company name', required: true),
      FieldSpec('companyEmail', 'Company email', required: true),
      FieldSpec('companyPhone', 'Company phone', required: true),
      FieldSpec('companyAddress', 'Company address', required: true),
      FieldSpec('companyWebsite', 'Company website'),
    ]);
    if (body == null) return;
    // `products-with-company`'s new-company branch reads `contact`, not
    // `phone` — sending `phone` here silently failed with "Missing
    // required fields: ... contact" on every submission.
    await d.send('POST', '/api/firm-admin/products-with-company', body: {
      'productData': {
        'name': body['productName'],
        'modelNo': body['modelNo'],
        'category': body['category'],
        'warranty': num.tryParse(body['warranty'] ?? '') ?? 12,
        'serviceCharge': num.tryParse(body['serviceCharge'] ?? '') ?? 0,
      },
      'companyData': {
        'name': body['companyName'],
        'email': body['companyEmail'],
        'contact': body['companyPhone'],
        'address': body['companyAddress'],
        'website': body['companyWebsite'],
      },
    }, success: 'Product and company created.', reloadKeys: ['products', 'companies']);
  }

  Future<void> _edit(FirmData d, Map<String, dynamic> p) async {
    // A picker, not a free-text ObjectId field — matches _create, and the backend
    // requires companyId to resolve to a real company (updateProduct throws
    // "The selected company does not exist." otherwise).
    final currentCompanyId = '${p['companyId'] ?? ''}';
    final companyId = await showDialog<String>(
      context: context,
      builder: (context) => SimpleDialog(
        backgroundColor: AppColors.surface,
        title: const Text('Company'),
        children: [
          for (final c in d.companies)
            SimpleDialogOption(
              onPressed: () => Navigator.of(context).pop(recordId(c)),
              child: Row(children: [
                Expanded(child: Text('${c['name']}')),
                if (recordId(c) == currentCompanyId) const Icon(PhosphorIconsRegular.checkCircle, size: 16, color: AppColors.accent),
              ]),
            ),
        ],
      ),
    );
    if (companyId == null || !mounted) return;
    final body = await showDynamicFormSheet(context, title: 'Edit product', submitLabel: 'Save', initial: p.map((k, v) => MapEntry(k, '$v')), fields: const [
      FieldSpec('name', 'Product name', required: true),
      FieldSpec('modelNo', 'Model no.', required: true),
      // category is required server-side too (updateProduct throws otherwise) —
      // was missing here, unlike every other product form in this app.
      FieldSpec('category', 'Category', required: true),
      FieldSpec('warranty', 'Warranty months'),
      FieldSpec('serviceCharge', 'Default service charge (₹)'),
    ]);
    if (body == null) return;
    await d.send('PUT', '/api/firm-admin/products/${recordId(p)}', body: {...body, 'companyId': companyId, 'warranty': num.tryParse(body['warranty'] ?? '') ?? 0, 'serviceCharge': num.tryParse(body['serviceCharge'] ?? '') ?? 0}, success: 'Product updated.', reloadKeys: ['products']);
  }
}
