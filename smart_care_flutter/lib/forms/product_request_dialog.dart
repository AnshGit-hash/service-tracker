part of '../main.dart';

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
  final List<ProductDraft> products = [ProductDraft()];

  List<Map<String, dynamic>> contacts = [];
  List<Map<String, dynamic>> catalog = [];
  List<Map<String, dynamic>> firms = [];
  String? selectedContactId;
  String? selectedFirmId;
  bool loadingLookups = true;
  bool uploadingBill = false;

  bool get isServiceRequest => widget.module.title == 'Service Requests';
  bool get isPreRma => widget.module.title == 'Pre-RMA Requests';

  @override
  void initState() {
    super.initState();
    _seedFromInitialItem();
    _loadLookups();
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
    required this.canRemove,
    required this.onChanged,
    required this.onRemove,
  });

  final ItemDraft item;
  final bool canRemove;
  final VoidCallback onChanged;
  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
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
                child: _field(item.purchaseDate, 'Purchase Date'),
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
                onSelected: (value) {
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

  factory ProductDraft.fromMap(Map<String, dynamic> map) {
    final draft = ProductDraft()
      ..productId.text = '${map['productId'] ?? ''}'
      ..productName.text = '${map['productName'] ?? map['name'] ?? ''}'
      ..modelNo.text = '${map['modelNo'] ?? map['model'] ?? ''}'
      ..companyId.text = '${map['companyId'] ?? ''}'
      ..companyName.text = '${map['companyName'] ?? ''}';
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
