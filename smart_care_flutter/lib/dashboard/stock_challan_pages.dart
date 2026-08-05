part of '../main.dart';

class StockDashboardPage extends StatefulWidget {
  const StockDashboardPage({
    super.key,
    required this.api,
    required this.products,
    required this.onChanged,
  });

  final ApiClient api;
  final List<Map<String, dynamic>> products;
  final Future<void> Function() onChanged;

  @override
  State<StockDashboardPage> createState() => _StockDashboardPageState();
}

class _StockDashboardPageState extends State<StockDashboardPage>
    with SingleTickerProviderStateMixin {
  late final TabController tabs;
  bool loading = true;
  String query = '';
  String filter = 'all';
  DateTime? startDate;
  DateTime? endDate;
  List<Map<String, dynamic>> inStock = [];
  List<Map<String, dynamic>> sentForService = [];
  List<Map<String, dynamic>> replacementStock = [];

  @override
  void initState() {
    super.initState();
    tabs = TabController(length: 3, vsync: this);
    fetch();
  }

  @override
  void dispose() {
    tabs.dispose();
    super.dispose();
  }

  Future<void> fetch() async {
    setState(() => loading = true);
    try {
      final results = await Future.wait([
        widget.api.request('GET', '/api/stock'),
        widget.api.request('GET', '/api/firm-admin/replacement-stock'),
      ]);
      final stock = results[0].data;
      inStock = stock is Map<String, dynamic>
          ? normalizeItems(stock['inStockItems'])
          : [];
      sentForService = stock is Map<String, dynamic>
          ? normalizeItems(stock['sentForServiceItems'])
          : [];
      replacementStock = normalizeItems(results[1].data)
          .map((e) => {...e, 'model': e['model'] ?? e['modelNo']})
          .toList();
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  List<Map<String, dynamic>> _filtered(List<Map<String, dynamic>> source) {
    final lower = query.toLowerCase().trim();
    final dateField = tabs.index == 2 ? 'addedAt' : 'lastStatusUpdateDate';
    var items = source.where((item) {
      final textOk =
          lower.isEmpty || jsonEncode(item).toLowerCase().contains(lower);
      if (!textOk) return false;
      final date = DateTime.tryParse('${item[dateField] ?? ''}');
      if (filter == 'today') {
        final now = DateTime.now();
        return date != null &&
            date.year == now.year &&
            date.month == now.month &&
            date.day == now.day;
      }
      if (filter == 'range') {
        if (date == null) return false;
        final afterStart = startDate == null ||
            !date.isBefore(DateTime(startDate!.year, startDate!.month, startDate!.day));
        final end = endDate == null
            ? null
            : DateTime(endDate!.year, endDate!.month, endDate!.day, 23, 59, 59);
        final beforeEnd = end == null || !date.isAfter(end);
        return afterStart && beforeEnd;
      }
      return true;
    }).toList();
    items.sort(
      (a, b) =>
          '${b[dateField] ?? ''}'.compareTo('${a[dateField] ?? ''}'),
    );
    return items;
  }

  @override
  Widget build(BuildContext context) {
    if (loading && inStock.isEmpty && sentForService.isEmpty) {
      return const Center(child: CircularProgressIndicator());
    }
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            children: [
              Row(
                children: [
                  const Expanded(
                    child: Text(
                      'Stock Overview',
                      style:
                          TextStyle(fontSize: 24, fontWeight: FontWeight.w900),
                    ),
                  ),
                  if (tabs.index == 2)
                    FilledButton.icon(
                      onPressed: _addReplacementStock,
                      icon: const Icon(Icons.add),
                      label: const Text('Add Replacement Stock'),
                    ),
                ],
              ),
              const SizedBox(height: 12),
              Wrap(
                spacing: 10,
                runSpacing: 10,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  SizedBox(
                    width: 330,
                    child: TextField(
                      decoration: const InputDecoration(
                        prefixIcon: Icon(Icons.search),
                        labelText: 'Search product, model, serial, RMA...',
                      ),
                      onChanged: (v) => setState(() => query = v),
                    ),
                  ),
                  SizedBox(
                    width: 170,
                    child: DropdownButtonFormField<String>(
                      initialValue: filter,
                      decoration: const InputDecoration(labelText: 'Date'),
                      items: const [
                        DropdownMenuItem(value: 'all', child: Text('All Time')),
                        DropdownMenuItem(value: 'today', child: Text('Today')),
                        DropdownMenuItem(value: 'range', child: Text('Range')),
                      ],
                      onChanged: (v) => setState(() => filter = v ?? 'all'),
                    ),
                  ),
                  if (filter == 'range') ...[
                    OutlinedButton.icon(
                      onPressed: () => _pickDate(true),
                      icon: const Icon(Icons.calendar_today),
                      label: Text(
                        startDate == null
                            ? 'Start'
                            : startDate!.toIso8601String().split('T').first,
                      ),
                    ),
                    OutlinedButton.icon(
                      onPressed: () => _pickDate(false),
                      icon: const Icon(Icons.event),
                      label: Text(
                        endDate == null
                            ? 'End'
                            : endDate!.toIso8601String().split('T').first,
                      ),
                    ),
                  ],
                  IconButton(
                    onPressed: fetch,
                    icon: const Icon(Icons.refresh),
                    tooltip: 'Refresh stock',
                  ),
                ],
              ),
            ],
          ),
        ),
        TabBar(
          controller: tabs,
          onTap: (_) => setState(() {}),
          isScrollable: true,
          indicatorColor: red,
          tabs: [
            Tab(text: 'In Stock (${inStock.length})'),
            Tab(text: 'Sent for Service (${sentForService.length})'),
            Tab(text: 'Replacement Stock (${replacementStock.length})'),
          ],
        ),
        Expanded(
          child: TabBarView(
            controller: tabs,
            children: [
              _stockList(_filtered(inStock), replacement: false),
              _stockList(_filtered(sentForService), replacement: false),
              _stockList(_filtered(replacementStock), replacement: true),
            ],
          ),
        ),
      ],
    );
  }

  Future<void> _pickDate(bool start) async {
    final picked = await showDatePicker(
      context: context,
      initialDate: DateTime.now(),
      firstDate: DateTime(2020),
      lastDate: DateTime(2100),
    );
    if (picked != null) {
      setState(() {
        if (start) {
          startDate = picked;
        } else {
          endDate = picked;
        }
      });
    }
  }

  Widget _stockList(List<Map<String, dynamic>> items, {required bool replacement}) {
    if (items.isEmpty) {
      return const Center(
        child: Text('No matching stock items.', style: TextStyle(color: Colors.white60)),
      );
    }
    return ListView.separated(
      padding: const EdgeInsets.all(16),
      itemCount: items.length,
      separatorBuilder: (_, _) => const SizedBox(height: 10),
      itemBuilder: (context, i) {
        final item = items[i];
        return Card(
          child: ListTile(
            leading: CircleAvatar(
              backgroundColor: replacement
                  ? Colors.green.withValues(alpha: .18)
                  : Colors.blue.withValues(alpha: .18),
              child: Icon(replacement ? Icons.inventory_2 : Icons.memory),
            ),
            title: Text(
              '${item['productName'] ?? item['name'] ?? 'Product'}',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
            subtitle: Text(
              [
                'Model: ${item['model'] ?? item['modelNo'] ?? '-'}',
                'Serial: ${item['serialNumber'] ?? '-'}',
                if (!replacement) 'RMA: ${item['rmaCode'] ?? '-'}',
                if (replacement && item['status'] == 'used')
                  'Used: ${item['usedInRma'] ?? item['usedInDirectBill'] ?? '-'}',
              ].join('\n'),
            ),
            isThreeLine: true,
            trailing: replacement
                ? PopupMenuButton<String>(
                    onSelected: (value) {
                      if (value == 'bill') _directStockBill(item);
                      if (value == 'delete') _deleteReplacement(item);
                    },
                    itemBuilder: (context) => [
                      if (item['status'] == 'available')
                        const PopupMenuItem(
                          value: 'bill',
                          child: Text('Direct Bill'),
                        ),
                      if (item['status'] == 'available')
                        const PopupMenuItem(
                          value: 'delete',
                          child: Text('Delete'),
                        ),
                    ],
                  )
                : StatusChip('${item['status'] ?? '-'}'),
            onTap: () => _details('Stock Item', item),
          ),
        );
      },
    );
  }

  Future<void> _addReplacementStock() async {
    final productId = await _selectProduct();
    if (productId == null) return;
    if (!mounted) return;
    final serials = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Add Replacement Stock'),
        content: TextField(
          controller: serials,
          minLines: 4,
          maxLines: 8,
          decoration: const InputDecoration(
            labelText: 'Serial Numbers',
            helperText: 'Separate by comma, space, or new line.',
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Add')),
        ],
      ),
    );
    if (ok != true) return;
    if (!mounted) return;
    final list = serials.text
        .split(RegExp(r'[\s,;]+'))
        .map((e) => e.trim())
        .where((e) => e.isNotEmpty)
        .toList();
    if (list.isEmpty) {
      showSnack(context, 'Enter at least one serial number.', error: true);
      return;
    }
    await _send(
      'POST',
      '/api/firm-admin/replacement-stock',
      body: {'productId': productId, 'serialNumbers': list},
      success: 'Replacement stock added.',
    );
  }

  Future<String?> _selectProduct() async {
    if (widget.products.isEmpty) {
      showSnack(context, 'No products loaded.', error: true);
      return null;
    }
    return showDialog<String>(
      context: context,
      builder: (context) => SimpleDialog(
        title: const Text('Select Product'),
        children: widget.products
            .map(
              (p) => SimpleDialogOption(
                onPressed: () => Navigator.pop(context, recordId(p)),
                child: Text('${p['name']} - ${p['modelNo'] ?? '-'}'),
              ),
            )
            .toList(),
      ),
    );
  }

  Future<void> _deleteReplacement(Map<String, dynamic> item) async {
    final ok = await _confirm('Delete serial ${item['serialNumber']} from replacement stock?');
    if (!ok) return;
    await _send(
      'DELETE',
      '/api/firm-admin/replacement-stock/${recordId(item)}',
      success: 'Replacement stock deleted.',
    );
  }

  Future<void> _directStockBill(Map<String, dynamic> item) async {
    final today = DateTime.now().toIso8601String().split('T').first;
    final result = await _form(
      'Direct Stock Bill',
      [
        MasterField('customerName', 'Customer Name', required: true),
        MasterField('customerPhone', 'WhatsApp Number', required: true),
        MasterField('alternatePhone', 'Alternate Phone'),
        MasterField('customerAddress', 'Customer Address'),
        MasterField('customerGstNumber', 'Customer GST No.'),
        MasterField('billDate', 'Bill Date'),
        MasterField('unitPrice', 'Unit Price', required: true, number: true),
        MasterField('discount', 'Discount', number: true),
        MasterField('taxPercent', 'Tax %', number: true),
        MasterField('roundOff', 'Round Off', number: true),
        MasterField(
          'paymentMode',
          'Payment Mode',
          options: const ['cash', 'upi', 'card', 'bank_transfer', 'e_fund_transfer', 'cheque', 'credit', 'other'],
        ),
        MasterField('paymentReference', 'Payment Reference'),
        MasterField('notes', 'Notes'),
      ],
      initial: {'billDate': today, 'discount': '0', 'taxPercent': '0', 'roundOff': '0', 'paymentMode': 'cash'},
    );
    if (result == null) return;
    await _send(
      'POST',
      '/api/firm-admin/direct-stock-bills',
      body: {
        ...result,
        'stockItemId': recordId(item),
        'unitPrice': num.tryParse('${result['unitPrice']}') ?? 0,
        'discount': num.tryParse('${result['discount']}') ?? 0,
        'taxPercent': num.tryParse('${result['taxPercent']}') ?? 0,
        'roundOff': num.tryParse('${result['roundOff']}') ?? 0,
      },
      success: 'Bill generated.',
    );
  }

  Future<Map<String, dynamic>?> _form(
    String title,
    List<MasterField> fields, {
    Map<String, String> initial = const {},
  }) {
    return showDialog<Map<String, dynamic>>(
      context: context,
      builder: (_) => _MasterFormDialog(
        title: title,
        initialValues: initial,
        sections: [MasterFormSection(title: title, fields: fields)],
      ),
    );
  }

  Future<void> _send(String method, String path, {Object? body, required String success}) async {
    try {
      await widget.api.request(method, path, body: body);
      if (mounted) showSnack(context, success);
      await fetch();
      await widget.onChanged();
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    }
  }

  Future<bool> _confirm(String message) async {
    return await showDialog<bool>(
          context: context,
          builder: (context) => AlertDialog(
            title: const Text('Confirm'),
            content: Text(message),
            actions: [
              TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
              FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Confirm')),
            ],
          ),
        ) ??
        false;
  }

  void _details(String title, Map<String, dynamic> item) {
    showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(title),
        content: SizedBox(width: 560, child: SingleChildScrollView(child: Text(prettyJson(item)))),
        actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('Close'))],
      ),
    );
  }
}

class TransportChallanDashboardPage extends StatefulWidget {
  const TransportChallanDashboardPage({super.key, required this.api});

  final ApiClient api;

  @override
  State<TransportChallanDashboardPage> createState() =>
      _TransportChallanDashboardPageState();
}

class _TransportChallanDashboardPageState
    extends State<TransportChallanDashboardPage>
    with SingleTickerProviderStateMixin {
  late final TabController tabs;
  bool loading = true;
  bool processing = false;
  String query = '';
  String historyQuery = '';
  List<Map<String, dynamic>> challans = [];

  @override
  void initState() {
    super.initState();
    tabs = TabController(length: 2, vsync: this);
    fetch();
  }

  @override
  void dispose() {
    tabs.dispose();
    super.dispose();
  }

  Future<void> fetch() async {
    setState(() => loading = true);
    try {
      final result = await widget.api.request('GET', '/api/firm-admin/transport-challans');
      challans = normalizeItems(result.data);
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  List<Map<String, dynamic>> get filteredChallans {
    final lower = query.toLowerCase().trim();
    if (lower.isEmpty) return challans;
    return challans
        .where((c) => jsonEncode(c).toLowerCase().contains(lower))
        .toList();
  }

  List<Map<String, dynamic>> get receivedHistory {
    final out = <Map<String, dynamic>>[];
    for (final challan in challans) {
      final items = challan['items'];
      if (items is List) {
        for (final item in items) {
          if (item is Map && item['received'] == true && item['receiveDetails'] is Map) {
            final details = Map<String, dynamic>.from(item['receiveDetails'] as Map);
            out.add({
              ...item.cast<String, dynamic>(),
              ...details,
              'challanNumber': challan['challanNumber'],
              'serviceCenterName': challan['serviceCenterName'],
              'id': '${recordId(challan)}-${item['serialNumber']}',
            });
          }
        }
      }
    }
    final lower = historyQuery.toLowerCase().trim();
    final filtered = lower.isEmpty
        ? out
        : out.where((e) => jsonEncode(e).toLowerCase().contains(lower)).toList();
    filtered.sort((a, b) => '${b['receivedAt'] ?? ''}'.compareTo('${a['receivedAt'] ?? ''}'));
    return filtered;
  }

  @override
  Widget build(BuildContext context) {
    if (loading && challans.isEmpty) {
      return const Center(child: CircularProgressIndicator());
    }
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.all(16),
          child: Row(
            children: [
              const Expanded(
                child: Text('Transport Challans', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w900)),
              ),
              OutlinedButton.icon(
                onPressed: processing ? null : _receiveItems,
                icon: const Icon(Icons.inventory),
                label: const Text('Receive Items'),
              ),
              const SizedBox(width: 8),
              FilledButton.icon(
                onPressed: processing ? null : _createChallan,
                icon: const Icon(Icons.add),
                label: const Text('Create Challan'),
              ),
            ],
          ),
        ),
        TabBar(
          controller: tabs,
          indicatorColor: red,
          tabs: const [Tab(text: 'Challans'), Tab(text: 'Received History')],
        ),
        Expanded(
          child: TabBarView(
            controller: tabs,
            children: [_challanList(), _historyList()],
          ),
        ),
      ],
    );
  }

  Widget _challanList() {
    return ListView.separated(
      padding: const EdgeInsets.all(16),
      itemCount: filteredChallans.length + 1,
      separatorBuilder: (_, _) => const SizedBox(height: 10),
      itemBuilder: (context, index) {
        if (index == 0) {
          return TextField(
            decoration: const InputDecoration(prefixIcon: Icon(Icons.search), labelText: 'Search challan, RMA, serial, service center...'),
            onChanged: (v) => setState(() => query = v),
          );
        }
        if (filteredChallans.isEmpty) {
          return const Center(child: Padding(padding: EdgeInsets.all(28), child: Text('No challans generated yet.')));
        }
        final challan = filteredChallans[index - 1];
        final status = '${challan['status'] ?? 'open'}';
        final locked = status != 'open';
        return Card(
          child: ListTile(
            leading: const CircleAvatar(child: Icon(Icons.local_shipping)),
            title: Text('${challan['challanNumber'] ?? 'Challan'}'),
            subtitle: Text(
              [
                '${challan['serviceCenterName'] ?? '-'}',
                '${(challan['items'] is List) ? (challan['items'] as List).length : 0} items',
                formatDate(challan['createdAt']),
              ].join('\n'),
            ),
            isThreeLine: true,
            trailing: PopupMenuButton<String>(
              onSelected: (value) {
                if (value == 'view') _details('Challan Details', challan);
                if (value == 'sent') _markSent(challan);
                if (value == 'pdf') {
                  openExternalUrl(context, '${challan['pdfUrl'] ?? ''}');
                }
                if (value == 'copy_pdf') {
                  _copyUrl('${challan['pdfUrl'] ?? ''}');
                }
                if (value == 'regen') _regeneratePdf(challan);
                if (value == 'edit') _editChallan(challan);
                if (value == 'delete') _deleteChallan(challan);
              },
              itemBuilder: (context) => [
                const PopupMenuItem(value: 'view', child: Text('View Details')),
                if (!locked) const PopupMenuItem(value: 'sent', child: Text('Mark Sent')),
                if ('${challan['pdfUrl'] ?? ''}'.isNotEmpty) ...[
                  const PopupMenuItem(value: 'pdf', child: Text('Open PDF')),
                  const PopupMenuItem(
                    value: 'copy_pdf',
                    child: Text('Copy PDF Link'),
                  ),
                ] else
                  const PopupMenuItem(value: 'regen', child: Text('Regenerate PDF')),
                if (!locked) const PopupMenuItem(value: 'edit', child: Text('Edit')),
                if (!locked) const PopupMenuItem(value: 'delete', child: Text('Delete')),
              ],
            ),
            onTap: () => _details('Challan Details', challan),
          ),
        );
      },
    );
  }

  Widget _historyList() {
    final items = receivedHistory;
    return ListView.separated(
      padding: const EdgeInsets.all(16),
      itemCount: items.length + 1,
      separatorBuilder: (_, _) => const SizedBox(height: 10),
      itemBuilder: (context, index) {
        if (index == 0) {
          return TextField(
            decoration: const InputDecoration(prefixIcon: Icon(Icons.search), labelText: 'Search received history...'),
            onChanged: (v) => setState(() => historyQuery = v),
          );
        }
        if (items.isEmpty) return const Center(child: Padding(padding: EdgeInsets.all(28), child: Text('No received items found.')));
        final item = items[index - 1];
        return Card(
          child: ListTile(
            leading: const Icon(Icons.download_done),
            title: Text('${item['productName'] ?? 'Product'} - ${item['serialNumber'] ?? '-'}'),
            subtitle: Text(
              [
                'Challan: ${item['challanNumber'] ?? '-'}',
                'Action: ${labelize('${item['action'] ?? '-'}')}',
                'Cost: ₹${item['repairCost'] ?? 0}',
                'Received: ${formatDate(item['receivedAt'])}',
              ].join('\n'),
            ),
            isThreeLine: true,
            onTap: () => _details('Receive Details', item),
          ),
        );
      },
    );
  }

  Future<void> _createChallan() async {
    final contacts = await _loadServiceContacts();
    var stock = await _loadServiceStock('');
    if (!mounted) return;
    final selected = <String>{};
    final cached = <String, Map<String, dynamic>>{
      for (final item in stock) _itemKey(item): item,
    };
    String? centerId;
    var newCenter = false;
    final centerName = TextEditingController();
    final centerPhone = TextEditingController();
    final centerAddress = TextEditingController();
    final notes = TextEditingController();
    final search = TextEditingController();

    final result = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, setLocal) => AlertDialog(
          title: const Text('Create Transport Challan'),
          content: SizedBox(
            width: 760,
            height: 620,
            child: Column(
              children: [
                DropdownButtonFormField<String>(
                  initialValue: centerId,
                  decoration: const InputDecoration(labelText: 'Service Center'),
                  items: [
                    ...contacts.map((c) => DropdownMenuItem(value: recordId(c), child: Text('${c['name']}'))),
                    const DropdownMenuItem(value: '__new__', child: Text('Add new service center')),
                  ],
                  onChanged: (v) {
                    setLocal(() {
                      newCenter = v == '__new__';
                      centerId = newCenter ? null : v;
                    });
                  },
                ),
                if (newCenter) ...[
                  const SizedBox(height: 8),
                  TextField(controller: centerName, decoration: const InputDecoration(labelText: 'Name')),
                  const SizedBox(height: 8),
                  TextField(controller: centerPhone, decoration: const InputDecoration(labelText: 'Phone')),
                  const SizedBox(height: 8),
                  TextField(controller: centerAddress, decoration: const InputDecoration(labelText: 'Address')),
                ],
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: search,
                        decoration: const InputDecoration(labelText: 'Search serial, RMA, customer'),
                      ),
                    ),
                    IconButton(
                      onPressed: () async {
                        final items = await _loadServiceStock(search.text);
                        for (final item in items) {
                          cached[_itemKey(item)] = item;
                        }
                        setLocal(() => stock = items);
                      },
                      icon: const Icon(Icons.search),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Expanded(
                  child: ListView.builder(
                    itemCount: stock.length,
                    itemBuilder: (context, i) {
                      final item = stock[i];
                      final key = _itemKey(item);
                      return CheckboxListTile(
                        value: selected.contains(key),
                        onChanged: (v) => setLocal(() {
                          if (v == true) {
                            selected.add(key);
                          } else {
                            selected.remove(key);
                          }
                        }),
                        title: Text('${item['productName']} - ${item['serialNumber']}'),
                        subtitle: Text(
                          '${item['rmaCode'] ?? '-'} • ${item['customerName'] ?? '-'}'
                          '${(item['customerNewSerial']?.toString() ?? '').isNotEmpty ? ' • Cust: ${item['customerNewSerial']}' : ''}',
                        ),
                      );
                    },
                  ),
                ),
                TextField(controller: notes, decoration: const InputDecoration(labelText: 'Notes')),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
            FilledButton(
              onPressed: () => Navigator.pop(context, {
                'newCenter': newCenter,
                'centerId': centerId,
                'centerName': centerName.text.trim(),
                'centerPhone': centerPhone.text.trim(),
                'centerAddress': centerAddress.text.trim(),
                'notes': notes.text.trim(),
                'items': selected.map((key) => cached[key]).whereType<Map<String, dynamic>>().toList(),
              }),
              child: const Text('Create'),
            ),
          ],
        ),
      ),
    );
    if (result == null) return;
    await _submitCreateChallan(result, contacts);
  }

  Future<void> _submitCreateChallan(
    Map<String, dynamic> form,
    List<Map<String, dynamic>> contacts,
  ) async {
    final items = normalizeItems(form['items']);
    if (items.isEmpty) {
      showSnack(context, 'Select at least one item.', error: true);
      return;
    }
    var centerId = '${form['centerId'] ?? ''}';
    var centerName = contacts
        .where((c) => recordId(c) == centerId)
        .map((c) => '${c['name']}')
        .firstOrNull;
    if (form['newCenter'] == true) {
      if ('${form['centerName'] ?? ''}'.isEmpty || '${form['centerPhone'] ?? ''}'.isEmpty) {
        showSnack(context, 'New service center name and phone are required.', error: true);
        return;
      }
      final result = await widget.api.request(
        'POST',
        '/api/firm-admin/service-contacts',
        body: {
          'name': form['centerName'],
          'phone': form['centerPhone'],
          'address': form['centerAddress'],
        },
      );
      final created = result.data is Map<String, dynamic>
          ? result.data as Map<String, dynamic>
          : <String, dynamic>{};
      centerId = recordId(created);
      centerName = '${created['name'] ?? form['centerName']}';
    }
    if (!mounted) return;
    if (centerId.isEmpty) {
      showSnack(context, 'Select a service center.', error: true);
      return;
    }
    await _send(
      'POST',
      '/api/firm-admin/transport-challans',
      body: {
        'serviceCenterId': centerId,
        'serviceCenterName': centerName,
        'notes': form['notes'],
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
      },
      success: 'Transport challan created.',
    );
  }

  Future<void> _editChallan(Map<String, dynamic> challan) async {
    final notes = TextEditingController(text: '${challan['notes'] ?? ''}');
    final result = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Edit ${challan['challanNumber'] ?? 'Challan'}'),
        content: TextField(controller: notes, maxLines: 4, decoration: const InputDecoration(labelText: 'Notes')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(context, {'notes': notes.text.trim()}), child: const Text('Save')),
        ],
      ),
    );
    if (result != null) {
      await _send(
        'PUT',
        '/api/firm-admin/transport-challans/${recordId(challan)}',
        body: {...challan, ...result},
        success: 'Challan updated.',
      );
    }
  }

  Future<void> _receiveItems() async {
    final receivable = <Map<String, dynamic>>[];
    for (final challan in challans.where((c) => ['sent', 'partially_received'].contains(c['status']))) {
      final items = challan['items'];
      if (items is List) {
        for (final item in items) {
          if (item is Map && item['received'] != true) {
            receivable.add({
              ...item.cast<String, dynamic>(),
              'originChallanId': recordId(challan),
              'challanNumber': challan['challanNumber'],
              'serviceCenterName': challan['serviceCenterName'],
            });
          }
        }
      }
    }
    final selected = <String, Map<String, dynamic>>{};
    final details = <String, Map<String, dynamic>>{};
    final result = await showDialog<List<Map<String, dynamic>>>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, setLocal) => AlertDialog(
          title: const Text('Receive Items'),
          content: SizedBox(
            width: 760,
            height: 560,
            child: receivable.isEmpty
                ? const Center(child: Text('No pending sent items to receive.'))
                : ListView.separated(
                    itemCount: receivable.length,
                    separatorBuilder: (_, _) => const Divider(),
                    itemBuilder: (context, i) {
                      final item = receivable[i];
                      final key = _itemKey(item);
                      details.putIfAbsent(key, () => {'action': 'repaired', 'repairCost': '0', 'newSerialNumber': '', 'remarks': ''});
                      final d = details[key]!;
                      return Column(
                        children: [
                          CheckboxListTile(
                            value: selected.containsKey(key),
                            onChanged: (v) => setLocal(() {
                              if (v == true) {
                                selected[key] = item;
                              } else {
                                selected.remove(key);
                              }
                            }),
                            title: Text('${item['productName']} - ${item['serialNumber']}'),
                            subtitle: Text('${item['challanNumber']} • ${item['serviceCenterName']}'),
                          ),
                          if (selected.containsKey(key))
                            Padding(
                              padding: const EdgeInsets.only(left: 16, right: 16, bottom: 10),
                              child: Column(
                                children: [
                                  DropdownButtonFormField<String>(
                                    initialValue: '${d['action']}',
                                    decoration: const InputDecoration(labelText: 'Action'),
                                    items: const [
                                      DropdownMenuItem(value: 'repaired', child: Text('Repaired')),
                                      DropdownMenuItem(value: 'replaced', child: Text('Replaced')),
                                      DropdownMenuItem(value: 'returned_unrepaired', child: Text('Returned Unrepaired')),
                                    ],
                                    onChanged: (v) => setLocal(() => d['action'] = v ?? 'repaired'),
                                  ),
                                  const SizedBox(height: 8),
                                  TextField(
                                    decoration: const InputDecoration(labelText: 'Repair Cost'),
                                    keyboardType: TextInputType.number,
                                    onChanged: (v) => d['repairCost'] = v,
                                  ),
                                  const SizedBox(height: 8),
                                  TextField(
                                    decoration: const InputDecoration(labelText: 'New Serial Number if replaced'),
                                    onChanged: (v) => d['newSerialNumber'] = v,
                                  ),
                                  const SizedBox(height: 8),
                                  TextField(
                                    decoration: const InputDecoration(labelText: 'Remarks'),
                                    onChanged: (v) => d['remarks'] = v,
                                  ),
                                ],
                              ),
                            ),
                        ],
                      );
                    },
                  ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
            FilledButton(
              onPressed: selected.isEmpty
                  ? null
                  : () => Navigator.pop(
                        context,
                        selected.entries.map((entry) => {...entry.value, ...details[entry.key]!}).toList(),
                      ),
              child: Text('Receive ${selected.length}'),
            ),
          ],
        ),
      ),
    );
    if (result == null || result.isEmpty) return;
    if (!mounted) return;
    for (final item in result) {
      if (item['action'] == 'replaced' && '${item['newSerialNumber'] ?? ''}'.trim().isEmpty) {
        showSnack(context, 'New serial number is required for replaced items.', error: true);
        return;
      }
    }
    await _send(
      'POST',
      '/api/firm-admin/transport-challans/receive',
      body: {
        'items': result
            .map((item) => {
                  'originChallanId': item['originChallanId'],
                  'serialNumber': item['serialNumber'],
                  'action': item['action'],
                  'repairCost': num.tryParse('${item['repairCost'] ?? 0}') ?? 0,
                  'newSerialNumber': item['newSerialNumber'],
                  'remarks': item['remarks'],
                })
            .toList(),
      },
      success: 'Items received.',
    );
  }

  Future<List<Map<String, dynamic>>> _loadServiceContacts() async {
    try {
      final result = await widget.api.request('GET', '/api/firm-admin/service-contacts');
      return normalizeItems(result.data);
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
      return [];
    }
  }

  Future<List<Map<String, dynamic>>> _loadServiceStock(String search) async {
    try {
      final query = search.trim().isEmpty ? '' : '?search=${Uri.encodeComponent(search.trim())}';
      final result = await widget.api.request('GET', '/api/firm-admin/transport-challans/stock$query');
      return normalizeItems(result.data);
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
      return [];
    }
  }

  Future<void> _markSent(Map<String, dynamic> challan) async {
    final ok = await _confirm('Mark ${challan['challanNumber']} as sent and update service items?');
    if (!ok) return;
    await _send(
      'PUT',
      '/api/firm-admin/transport-challans/${recordId(challan)}/status',
      body: {'status': 'sent'},
      success: 'Challan marked as sent.',
    );
  }

  Future<void> _regeneratePdf(Map<String, dynamic> challan) async {
    await _send(
      'POST',
      '/api/firm-admin/transport-challans/${recordId(challan)}/regenerate-pdf',
      body: {},
      success: 'PDF regenerated.',
    );
  }

  Future<void> _deleteChallan(Map<String, dynamic> challan) async {
    final ok = await _confirm('Delete challan ${challan['challanNumber']}?');
    if (!ok) return;
    await _send(
      'DELETE',
      '/api/firm-admin/transport-challans/${recordId(challan)}',
      success: 'Challan deleted.',
    );
  }

  String _itemKey(Map<String, dynamic> item) =>
      '${item['serviceRequestId'] ?? item['originChallanId'] ?? ''}-${item['serialNumber'] ?? ''}';

  Future<void> _copyUrl(String url) async {
    if (url.trim().isEmpty) {
      showSnack(context, 'No PDF URL available.', error: true);
      return;
    }
    await Clipboard.setData(ClipboardData(text: url));
    if (mounted) showSnack(context, 'PDF link copied.');
  }

  Future<void> _send(String method, String path, {Object? body, required String success}) async {
    setState(() => processing = true);
    try {
      await widget.api.request(method, path, body: body);
      if (mounted) showSnack(context, success);
      await fetch();
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => processing = false);
    }
  }

  Future<bool> _confirm(String message) async {
    return await showDialog<bool>(
          context: context,
          builder: (context) => AlertDialog(
            title: const Text('Confirm'),
            content: Text(message),
            actions: [
              TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
              FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Confirm')),
            ],
          ),
        ) ??
        false;
  }

  void _details(String title, Map<String, dynamic> item) {
    showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(title),
        content: SizedBox(width: 680, child: SingleChildScrollView(child: Text(prettyJson(item)))),
        actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('Close'))],
      ),
    );
  }
}
