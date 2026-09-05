part of '../main.dart';

DateTime? _parsePurchaseDate(String raw) {
  final s = raw.trim();
  if (s.isEmpty) return null;

  // Try ISO-ish formats first (e.g. yyyy-MM-dd).
  final direct = DateTime.tryParse(s);
  if (direct != null) return direct;

  // Fallback: dd/MM/yyyy or dd-MM-yyyy.
  final m = RegExp(r'^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$').firstMatch(s);
  if (m == null) return null;

  final day = int.tryParse(m.group(1) ?? '');
  final month = int.tryParse(m.group(2) ?? '');
  final year = int.tryParse(m.group(3) ?? '');
  if (day == null || month == null || year == null) return null;

  return DateTime(year, month, day);
}

/// Returns:
/// - `true/false` when we can compute warranty status
/// - `null` when auto-computation should not override `inWarranty`.
bool? computeInWarrantyOrNull(String purchaseDateRaw, int warrantyMonths) {
  if (warrantyMonths < 0) return null; // unknown warranty => don't auto-toggle

  final purchaseDate = _parsePurchaseDate(purchaseDateRaw);
  if (purchaseDate == null) return null;

  // If warrantyMonths is 0, treat as expired immediately after purchase date.
  if (warrantyMonths == 0) return false;

  final expiry = DateTime(
    purchaseDate.year,
    purchaseDate.month + warrantyMonths,
    purchaseDate.day,
  );
  final now = DateTime.now();
  return !now.isAfter(expiry); // now <= expiry
}

class ProductRequestDialog extends StatefulWidget {
  const ProductRequestDialog({
    super.key,
    required this.api,
    required this.module,
    required this.session,
    this.initialItem,
  });

  final ApiClient api;
  final ApiModule module;
  final UserSession session;
  final Map<String, dynamic>? initialItem;

  @override
  State<ProductRequestDialog> createState() => _ProductRequestDialogState();
}

class _ProductRequestDialogState extends State<ProductRequestDialog> {
  final billReference = TextEditingController();
  final billImageUrl = TextEditingController();
  final overallCharge = TextEditingController(text: '0');
  final manualContactId = TextEditingController();
  final manualFirmId = TextEditingController();
  final preRmaCode = TextEditingController();
  final List<ProductDraft> products = [ProductDraft()];

  List<Map<String, dynamic>> contacts = [];
  List<Map<String, dynamic>> catalog = [];
  List<Map<String, dynamic>> firms = [];
  String? selectedContactId;
  String? selectedFirmId;
  String? validatedPreRmaCode;
  bool loadingLookups = true;
  bool uploadingBill = false;
  bool fetchingPreRma = false;

  bool get isServiceRequest => widget.module.title == 'Service Requests';
  bool get isPreRma => widget.module.title == 'Pre-RMA Requests';
  bool get isCreating => widget.initialItem == null;

  @override
  void initState() {
    super.initState();
    _seedFromInitialItem();
    _loadLookups();
  }

  @override
  void dispose() {
    billReference.dispose();
    billImageUrl.dispose();
    overallCharge.dispose();
    manualContactId.dispose();
    manualFirmId.dispose();
    preRmaCode.dispose();
    super.dispose();
  }

  void _seedFromInitialItem() {
    final item = widget.initialItem;
    if (item == null) return;
    billReference.text = '${valueOf(item, 'billReferenceNo') ?? ''}';
    billImageUrl.text =
        '${valueOf(item, 'billImageUrl') ?? valueOf(item, 'billImage') ?? ''}';
    overallCharge.text = '${valueOf(item, 'overallServiceCharge') ?? 0}';
    selectedContactId = valueOf(item, 'contactId')?.toString();
    manualContactId.text = selectedContactId ?? '';
    final existing = valueOf(item, 'servicedProducts');
    if (existing is List && existing.isNotEmpty) {
      products
        ..clear()
        ..addAll(
          existing.whereType<Map>().map(
            (raw) => ProductDraft.fromMap(Map<String, dynamic>.from(raw)),
          ),
        );
    }
  }

  Future<void> _loadLookups() async {
    try {
      if (isServiceRequest) {
        final results = await Future.wait([
          widget.api.request('GET', '/api/firm-admin/contacts'),
          widget.api.request('GET', '/api/firm-admin/products'),
        ]);
        contacts = normalizeItems(results[0].data);
        catalog = normalizeItems(results[1].data);
      } else if (isPreRma) {
        final result = await widget.api.request('GET', '/api/public/firms');
        firms = normalizeItems(result.data);
      }
    } catch (_) {
      // The form still works with manual fields if lookup endpoints are blocked.
    } finally {
      if (mounted) setState(() => loadingLookups = false);
    }
  }

  Future<void> _fetchPreRma() async {
    final code = preRmaCode.text.trim().toUpperCase();
    if (code.length < 4) {
      showSnack(context, 'Enter a valid Pre-RMA code.', error: true);
      return;
    }
    setState(() => fetchingPreRma = true);
    try {
      final result = await widget.api.request(
        'GET',
        '/api/firm-admin/pre-service-requests/$code',
      );
      final data = result.data is Map
          ? Map<String, dynamic>.from(result.data as Map)
          : <String, dynamic>{};

      final customer = data['customerDetails'];
      if (customer is Map) {
        final phone = '${customer['phone'] ?? ''}'.trim();
        final match = firstRecordWhere(
          contacts,
          (contact) => '${contact['phone'] ?? ''}'.trim() == phone,
        );
        if (match != null) {
          selectedContactId = recordId(match);
          manualContactId.text = selectedContactId ?? '';
          if (mounted) {
            showSnack(
              context,
              'Matched contact: ${match['name'] ?? phone}',
            );
          }
        } else if (mounted) {
          showSnack(
            context,
            'Customer ${customer['name'] ?? phone} not in contacts. Select or create a contact.',
            error: true,
          );
        }
      }

      final nested = data['data'];
      final rawProducts = nested is Map
          ? nested['servicedProducts']
          : data['servicedProducts'];
      if (rawProducts is List && rawProducts.isNotEmpty) {
        products
          ..clear()
          ..addAll(
            rawProducts.whereType<Map>().map((raw) {
              final draft = ProductDraft.fromMap(
                Map<String, dynamic>.from(raw),
              );
              draft.matchCatalog(catalog);
              return draft;
            }),
          );
      }

      validatedPreRmaCode = '${data['preRmaCode'] ?? code}';
      preRmaCode.text = validatedPreRmaCode!;
      if (mounted) {
        setState(() {});
        showSnack(context, 'Pre-RMA $validatedPreRmaCode imported.');
      }
    } catch (e) {
      validatedPreRmaCode = null;
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => fetchingPreRma = false);
    }
  }

  void _submit() {
    final servicedProducts = products
        .where((product) => product.hasUsefulData)
        .map((product) => product.toJson(requireIds: isServiceRequest))
        .toList();
    if (servicedProducts.isEmpty) {
      showSnack(context, 'Add at least one serviced product.', error: true);
      return;
    }

    final body = <String, dynamic>{'servicedProducts': servicedProducts};
    if (isServiceRequest) {
      final contactId = selectedContactId ?? manualContactId.text.trim();
      if (contactId.isEmpty) {
        showSnack(context, 'Select or enter a contact.', error: true);
        return;
      }
      body['contactId'] = contactId;
      body['billReferenceNo'] = billReference.text.trim();
      body['billImageUrl'] = billImageUrl.text.trim().isEmpty
          ? null
          : billImageUrl.text.trim();
      body['overallServiceCharge'] =
          num.tryParse(overallCharge.text.trim()) ?? 0;
      if (validatedPreRmaCode != null) {
        body['preRmaCode'] = validatedPreRmaCode;
      }
    }
    if (isPreRma) {
      final firmId = selectedFirmId ?? manualFirmId.text.trim();
      if (firmId.isEmpty) {
        showSnack(context, 'Select or enter a firm.', error: true);
        return;
      }
      body['firmId'] = firmId;
    }
    Navigator.pop(context, body);
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(
        widget.initialItem == null
            ? widget.module.createLabel ?? 'Create Request'
            : 'Edit ${widget.module.shortTitle}',
      ),
      content: SizedBox(
        width: 620,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (loadingLookups) const LinearProgressIndicator(),
              if (isServiceRequest) ...[
                if (isCreating) ...[
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(
                        child: TextField(
                          controller: preRmaCode,
                          textCapitalization: TextCapitalization.characters,
                          decoration: InputDecoration(
                            labelText: 'Pre-RMA Code (optional)',
                            hintText: 'PRE-XXXX',
                            helperText: validatedPreRmaCode == null
                                ? 'Import a customer Pre-RMA to prefill products'
                                : 'Imported: $validatedPreRmaCode',
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      Padding(
                        padding: const EdgeInsets.only(top: 8),
                        child: OutlinedButton.icon(
                          onPressed: fetchingPreRma ? null : _fetchPreRma,
                          icon: fetchingPreRma
                              ? const SizedBox(
                                  width: 16,
                                  height: 16,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                  ),
                                )
                              : const Icon(Icons.download),
                          label: const Text('Import'),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                ],
                _contactPicker(),
                const SizedBox(height: 10),
                TextField(
                  controller: billReference,
                  decoration: const InputDecoration(
                    labelText: 'Bill Reference No',
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: billImageUrl,
                  decoration: const InputDecoration(
                    labelText: 'Bill Image URL',
                  ),
                ),
                const SizedBox(height: 8),
                Align(
                  alignment: Alignment.centerLeft,
                  child: OutlinedButton.icon(
                    onPressed: uploadingBill ? null : _uploadBillImage,
                    icon: uploadingBill
                        ? const SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.image),
                    label: Text(
                      uploadingBill ? 'Uploading...' : 'Choose Bill Image',
                    ),
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: overallCharge,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(
                    labelText: 'Overall Service Charge',
                  ),
                ),
                const SizedBox(height: 16),
              ],
              if (isPreRma) ...[_firmPicker(), const SizedBox(height: 16)],
              Row(
                children: [
                  const Expanded(
                    child: Text(
                      'Serviced Products',
                      style: TextStyle(
                        fontSize: 18,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                  OutlinedButton.icon(
                    onPressed: () =>
                        setState(() => products.add(ProductDraft())),
                    icon: const Icon(Icons.add),
                    label: const Text('Add Product'),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              for (var i = 0; i < products.length; i++) ...[
                ProductDraftCard(
                  index: i,
                  draft: products[i],
                  catalog: catalog,
                  requireIds: isServiceRequest,
                  onChanged: () => setState(() {}),
                  onRemove: products.length == 1
                      ? null
                      : () => setState(() => products.removeAt(i)),
                ),
                const SizedBox(height: 12),
              ],
            ],
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        FilledButton(onPressed: _submit, child: const Text('Submit')),
      ],
    );
  }

  Future<void> _uploadBillImage() async {
    try {
      final picker = ImagePicker();
      final image = await picker.pickImage(
        source: ImageSource.gallery,
        imageQuality: 88,
      );
      if (image == null) return;
      setState(() => uploadingBill = true);
      final bytes = await image.readAsBytes();
      final result = await widget.api.uploadBytes(
        path: '/api/upload',
        fieldName: 'file',
        fileName: image.name,
        bytes: bytes,
        fields: {'type': 'bills'},
      );
      final data = result.data;
      final url = data is Map<String, dynamic> ? '${data['fileUrl'] ?? ''}' : '';
      if (url.isEmpty) throw Exception('Upload completed without a file URL.');
      billImageUrl.text = url;
      if (mounted) {
        setState(() {});
        showSnack(context, 'Bill image uploaded.');
      }
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => uploadingBill = false);
    }
  }

  Widget _contactPicker() {
    if (contacts.isEmpty) {
      return TextField(
        controller: manualContactId,
        decoration: const InputDecoration(labelText: 'Contact ID'),
      );
    }
    return DropdownButtonFormField<String>(
      key: ValueKey(selectedContactId ?? 'contact-none'),
      initialValue: selectedContactId,
      decoration: const InputDecoration(labelText: 'Customer / Dealer Contact'),
      items: contacts.map((contact) {
        final id = recordId(contact);
        return DropdownMenuItem(
          value: id,
          child: Text(
            '${contact['name'] ?? 'Contact'}  ${contact['phone'] ?? ''}',
            overflow: TextOverflow.ellipsis,
          ),
        );
      }).toList(),
      onChanged: (value) => setState(() {
        selectedContactId = value;
        manualContactId.text = value ?? '';
      }),
    );
  }

  Widget _firmPicker() {
    if (firms.isEmpty) {
      return TextField(
        controller: manualFirmId,
        decoration: const InputDecoration(labelText: 'Firm ID'),
      );
    }
    return DropdownButtonFormField<String>(
      initialValue: selectedFirmId,
      decoration: const InputDecoration(labelText: 'Service Firm'),
      items: firms.map((firm) {
        final id = recordId(firm);
        return DropdownMenuItem(
          value: id,
          child: Text('${firm['name'] ?? 'Firm'}'),
        );
      }).toList(),
      onChanged: (value) => setState(() {
        selectedFirmId = value;
        manualFirmId.text = value ?? '';
      }),
    );
  }
}

class ProductDraftCard extends StatelessWidget {
  const ProductDraftCard({
    super.key,
    required this.index,
    required this.draft,
    required this.catalog,
    required this.requireIds,
    required this.onChanged,
    this.onRemove,
  });

  final int index;
  final ProductDraft draft;
  final List<Map<String, dynamic>> catalog;
  final bool requireIds;
  final VoidCallback onChanged;
  final VoidCallback? onRemove;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: const Color(0xFF111827),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  'Product ${index + 1}',
                  style: const TextStyle(fontWeight: FontWeight.w800),
                ),
              ),
              if (onRemove != null)
                IconButton(
                  onPressed: onRemove,
                  icon: const Icon(Icons.delete_outline),
                ),
            ],
          ),
          if (catalog.isNotEmpty)
            DropdownButtonFormField<String>(
              initialValue: draft.productId.text.isEmpty
                  ? null
                  : draft.productId.text,
              decoration: const InputDecoration(labelText: 'Product'),
              items: catalog.map((product) {
                final id = recordId(product);
                return DropdownMenuItem(
                  value: id,
                  child: Text(
                    '${product['name'] ?? product['productName'] ?? 'Product'}  ${product['modelNo'] ?? product['model'] ?? ''}',
                    overflow: TextOverflow.ellipsis,
                  ),
                );
              }).toList(),
              onChanged: (value) {
                final selected = firstRecordWhere(
                  catalog,
                  (product) => recordId(product) == value,
                );
                if (selected != null) {
                  draft.applyProduct(selected);
                  onChanged();
                }
              },
            )
          else
            _field(draft.productName, 'Product Name', onChanged),
          const SizedBox(height: 10),
          Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              SizedBox(
                width: 180,
                child: _field(draft.modelNo, 'Model No', onChanged),
              ),
              SizedBox(
                width: 180,
                child: _field(draft.companyName, 'Company Name', onChanged),
              ),
              if (requireIds && catalog.isEmpty)
                SizedBox(
                  width: 180,
                  child: _field(draft.productId, 'Product ID', onChanged),
                ),
              if (requireIds && catalog.isEmpty)
                SizedBox(
                  width: 180,
                  child: _field(draft.companyId, 'Company ID', onChanged),
                ),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              const Expanded(
                child: Text(
                  'Items / Serial Numbers',
                  style: TextStyle(fontWeight: FontWeight.w700),
                ),
              ),
              TextButton.icon(
                onPressed: () {
                  draft.items.add(ItemDraft());
                  onChanged();
                },
                icon: const Icon(Icons.add),
                label: const Text('Add Item'),
              ),
            ],
          ),
          for (var i = 0; i < draft.items.length; i++) ...[
            ItemDraftRow(
              item: draft.items[i],
              warrantyMonths: draft.warrantyMonths,
              canRemove: draft.items.length > 1,
              onChanged: onChanged,
              onRemove: () {
                draft.items.removeAt(i);
                onChanged();
              },
            ),
            const SizedBox(height: 8),
          ],
        ],
      ),
    );
  }

  Widget _field(
    TextEditingController controller,
    String label,
    VoidCallback onChanged,
  ) {
    return TextField(
      controller: controller,
      onChanged: (_) => onChanged(),
      decoration: InputDecoration(labelText: label),
    );
  }
}

class ItemDraftRow extends StatelessWidget {
  const ItemDraftRow({
    super.key,
    required this.item,
    required this.warrantyMonths,
    required this.canRemove,
    required this.onChanged,
    required this.onRemove,
  });

  final ItemDraft item;
  final int warrantyMonths;
  final bool canRemove;
  final VoidCallback onChanged;
  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
    final computed = computeInWarrantyOrNull(
      item.purchaseDate.text,
      warrantyMonths,
    );
    final autoMode = computed != null;
    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: panelSoft,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Column(
        children: [
          Row(
            children: [
              Expanded(child: _field(item.serialNumber, 'Serial Number')),
              const SizedBox(width: 8),
              if (canRemove)
                IconButton(onPressed: onRemove, icon: const Icon(Icons.close)),
            ],
          ),
          const SizedBox(height: 8),
          TextField(
            controller: item.problemDescription,
            minLines: 2,
            maxLines: 4,
            onChanged: (_) => onChanged(),
            decoration: const InputDecoration(labelText: 'Problem Description'),
          ),
          const SizedBox(height: 8),
          Wrap(
            spacing: 10,
            runSpacing: 10,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              SizedBox(
                width: 170,
                child: TextField(
                  controller: item.purchaseDate,
                  onChanged: (_) {
                    final value = computeInWarrantyOrNull(
                      item.purchaseDate.text,
                      warrantyMonths,
                    );
                    if (value != null) item.inWarranty = value;
                    onChanged();
                  },
                  decoration:
                      const InputDecoration(labelText: 'Purchase Date'),
                ),
              ),
              SizedBox(
                width: 150,
                child: _field(
                  item.serviceCharge,
                  'Service Charge',
                  number: true,
                ),
              ),
              FilterChip(
                selected: item.inWarranty,
                label: const Text('In Warranty'),
                onSelected: autoMode
                    ? null
                    : (value) {
                        item.inWarranty = value;
                        onChanged();
                      },
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _field(
    TextEditingController controller,
    String label, {
    bool number = false,
  }) {
    return TextField(
      controller: controller,
      keyboardType: number ? TextInputType.number : TextInputType.text,
      onChanged: (_) => onChanged(),
      decoration: InputDecoration(labelText: label),
    );
  }
}

class ProductDraft {
  ProductDraft();

  final productId = TextEditingController();
  final productName = TextEditingController();
  final modelNo = TextEditingController();
  final companyId = TextEditingController();
  final companyName = TextEditingController();
  final List<ItemDraft> items = [ItemDraft()];
  int warrantyMonths = -1; // -1 => unknown warranty (auto toggle disabled)

  factory ProductDraft.fromMap(Map<String, dynamic> map) {
    final draft = ProductDraft()
      ..productId.text = '${map['productId'] ?? ''}'
      ..productName.text = '${map['productName'] ?? map['name'] ?? ''}'
      ..modelNo.text = '${map['modelNo'] ?? map['model'] ?? ''}'
      ..companyId.text = '${map['companyId'] ?? ''}'
      ..companyName.text = '${map['companyName'] ?? ''}';

    if (map['warranty'] != null) {
      draft.warrantyMonths = _coerceWarrantyMonths(map['warranty']);
      draft._recalcInWarrantyFromPurchaseDates();
    }

    final existingItems = map['items'];
    if (existingItems is List && existingItems.isNotEmpty) {
      draft.items
        ..clear()
        ..addAll(
          existingItems.whereType<Map>().map(
            (raw) => ItemDraft.fromMap(Map<String, dynamic>.from(raw)),
          ),
        );
    }
    return draft;
  }

  bool get hasUsefulData =>
      productName.text.trim().isNotEmpty ||
      productId.text.trim().isNotEmpty ||
      items.any((item) => item.serialNumber.text.trim().isNotEmpty);

  void applyProduct(Map<String, dynamic> product) {
    productId.text = recordId(product);
    productName.text = '${product['name'] ?? product['productName'] ?? ''}';
    modelNo.text = '${product['modelNo'] ?? product['model'] ?? ''}';
    companyId.text =
        '${product['companyId'] ?? valueOf(product, 'company._id') ?? valueOf(product, 'company.id') ?? ''}';
    companyName.text =
        '${product['companyName'] ?? valueOf(product, 'company.name') ?? ''}';

    warrantyMonths = _coerceWarrantyMonths(product['warranty']);
    _recalcInWarrantyFromPurchaseDates();
  }

  static int _coerceWarrantyMonths(dynamic raw) {
    if (raw == null) return 0;
    final s = raw.toString().trim();
    if (s.isEmpty) return 0;
    return int.tryParse(s) ?? 0;
  }

  void _recalcInWarrantyFromPurchaseDates() {
    for (final item in items) {
      final computed = computeInWarrantyOrNull(
        item.purchaseDate.text,
        warrantyMonths,
      );
      if (computed != null) item.inWarranty = computed;
    }
  }

  void matchCatalog(List<Map<String, dynamic>> catalog) {
    if (catalog.isEmpty) return;
    final name = productName.text.trim().toLowerCase();
    final model = modelNo.text.trim().toLowerCase();
    final match = firstRecordWhere(catalog, (product) {
      final productNameValue =
          '${product['name'] ?? product['productName'] ?? ''}'
              .trim()
              .toLowerCase();
      final modelValue = '${product['modelNo'] ?? product['model'] ?? ''}'
          .trim()
          .toLowerCase();
      if (model.isNotEmpty && model == modelValue) return true;
      if (name.isNotEmpty && name == productNameValue) return true;
      return false;
    });
    if (match == null) return;
    productId.text = recordId(match);
    companyId.text =
        '${match['companyId'] ?? valueOf(match, 'company._id') ?? valueOf(match, 'company.id') ?? companyId.text}';
    if (companyName.text.trim().isEmpty) {
      companyName.text =
          '${match['companyName'] ?? valueOf(match, 'company.name') ?? ''}';
    }
    if (productName.text.trim().isEmpty) {
      productName.text = '${match['name'] ?? match['productName'] ?? ''}';
    }
    if (modelNo.text.trim().isEmpty) {
      modelNo.text = '${match['modelNo'] ?? match['model'] ?? ''}';
    }

    warrantyMonths = _coerceWarrantyMonths(match['warranty']);
    _recalcInWarrantyFromPurchaseDates();
  }

  Map<String, dynamic> toJson({required bool requireIds}) => {
    if (requireIds) 'productId': productId.text.trim(),
    'productName': productName.text.trim(),
    'modelNo': modelNo.text.trim(),
    if (requireIds) 'companyId': companyId.text.trim(),
    'companyName': companyName.text.trim(),
    'quantity': items.length,
    'items': items.map((item) => item.toJson()).toList(),
  };
}

class ItemDraft {
  ItemDraft();

  final serialNumber = TextEditingController();
  final problemDescription = TextEditingController();
  final purchaseDate = TextEditingController();
  final serviceCharge = TextEditingController(text: '0');
  bool inWarranty = true;

  factory ItemDraft.fromMap(Map<String, dynamic> map) => ItemDraft()
    ..serialNumber.text = '${map['serialNumber'] ?? ''}'
    ..problemDescription.text = '${map['problemDescription'] ?? ''}'
    ..purchaseDate.text = '${map['purchaseDate'] ?? ''}'
    ..serviceCharge.text = '${map['serviceCharge'] ?? 0}'
    ..inWarranty = map['inWarranty'] == true;

  Map<String, dynamic> toJson() => {
    'serialNumber': serialNumber.text.trim(),
    'problemDescription': problemDescription.text.trim(),
    'purchaseDate': purchaseDate.text.trim(),
    'inWarranty': inWarranty,
    'serviceCharge': num.tryParse(serviceCharge.text.trim()) ?? 0,
  };
}
