part of '../main.dart';

class ServiceRequestDetailsDialog extends StatefulWidget {
  const ServiceRequestDetailsDialog({
    super.key,
    required this.request,
    required this.api,
    this.onOpenDocuments,
    this.onChanged,
  });

  final Map<String, dynamic> request;
  final ApiClient api;
  final VoidCallback? onOpenDocuments;
  final VoidCallback? onChanged;

  @override
  State<ServiceRequestDetailsDialog> createState() =>
      _ServiceRequestDetailsDialogState();
}

class _ServiceRequestDetailsDialogState
    extends State<ServiceRequestDetailsDialog> {
  late Map<String, dynamic> request;
  bool recordingPayment = false;
  final paymentAmount = TextEditingController();
  final paymentMode = TextEditingController(text: 'cash');
  final paymentReference = TextEditingController();

  @override
  void initState() {
    super.initState();
    request = Map<String, dynamic>.from(widget.request);
  }

  @override
  void dispose() {
    paymentAmount.dispose();
    paymentMode.dispose();
    paymentReference.dispose();
    super.dispose();
  }

  Map<String, dynamic> get collectible {
    final raw = request['collectible'];
    if (raw is Map) return Map<String, dynamic>.from(raw);
    return {
      'serviceCharge': request['overallServiceCharge'] ?? 0,
      'courierCharge': 0,
      'amountDue': request['overallServiceCharge'] ?? 0,
      'amountCollected': 0,
      'balanceDue': request['overallServiceCharge'] ?? 0,
    };
  }

  Future<void> _recordPayment() async {
    final amount = num.tryParse(paymentAmount.text.trim()) ?? 0;
    if (amount <= 0) {
      showSnack(context, 'Enter a valid payment amount.', error: true);
      return;
    }
    setState(() => recordingPayment = true);
    try {
      final result = await widget.api.request(
        'POST',
        '/api/employee/service-requests/${recordId(request)}/payment',
        body: {
          'amount': amount,
          'paymentMode': paymentMode.text.trim().isEmpty
              ? 'cash'
              : paymentMode.text.trim(),
          'paymentReference': paymentReference.text.trim(),
        },
      );
      final data = result.data is Map
          ? Map<String, dynamic>.from(result.data as Map)
          : <String, dynamic>{};
      if (data['breakdown'] is Map) {
        request['collectible'] = Map<String, dynamic>.from(
          data['breakdown'] as Map,
        );
      }
      final payments = normalizeItems(request['payments']);
      if (data['payment'] is Map) {
        payments.add(Map<String, dynamic>.from(data['payment'] as Map));
        request['payments'] = payments;
      }
      paymentAmount.clear();
      paymentReference.clear();
      if (mounted) {
        setState(() {});
        showSnack(context, 'Payment recorded.');
      }
      widget.onChanged?.call();
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => recordingPayment = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final products = normalizeItems(request['servicedProducts']);
    final statusUpdates = normalizeItems(request['statusUpdates'])
      ..sort(
        (a, b) =>
            '${b['updatedAt'] ?? ''}'.compareTo('${a['updatedAt'] ?? ''}'),
      );
    final scUpdates = normalizeItems(request['serviceCenterStatusUpdates'])
      ..sort(
        (a, b) =>
            '${b['updatedAt'] ?? ''}'.compareTo('${a['updatedAt'] ?? ''}'),
      );
    final requester = request['requesterInfo'] is Map
        ? Map<String, dynamic>.from(request['requesterInfo'] as Map)
        : <String, dynamic>{};
    final billUrl =
        '${request['billImageUrl'] ?? request['billImage'] ?? ''}'.trim();
    final approved = request['digitalApproval'] != null;
    final c = collectible;

    return AlertDialog(
      title: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('Service Request Details'),
                const SizedBox(height: 4),
                Text(
                  '${request['rmaCode'] ?? 'RMA'}',
                  style: const TextStyle(
                    fontSize: 14,
                    color: Colors.white60,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ],
            ),
          ),
          StatusChip('${request['status'] ?? '-'}'),
        ],
      ),
      content: SizedBox(
        width: 720,
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: const Color(0xFF422006),
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: Colors.amber.shade800),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      'Collect from customer: ₹${c['balanceDue'] ?? 0}',
                      style: const TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w800,
                        color: Colors.amberAccent,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      'Service ₹${c['serviceCharge'] ?? 0} + Courier ₹${c['courierCharge'] ?? 0} = Due ₹${c['amountDue'] ?? 0} (Collected ₹${c['amountCollected'] ?? 0})',
                      style: const TextStyle(fontSize: 12, color: Colors.white70),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: paymentAmount,
                      keyboardType: TextInputType.number,
                      decoration: const InputDecoration(
                        labelText: 'Collect Amount',
                      ),
                    ),
                    const SizedBox(height: 8),
                    TextField(
                      controller: paymentMode,
                      decoration: const InputDecoration(
                        labelText: 'Payment Mode (cash/upi/card/...)',
                      ),
                    ),
                    const SizedBox(height: 8),
                    TextField(
                      controller: paymentReference,
                      decoration: const InputDecoration(
                        labelText: 'Payment Reference',
                      ),
                    ),
                    const SizedBox(height: 8),
                    FilledButton(
                      onPressed: recordingPayment ? null : _recordPayment,
                      child: Text(
                        recordingPayment ? 'Saving...' : 'Record Payment',
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 16),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  _infoChip(Icons.calendar_today, 'Created', formatDate(request['createdAt'])),
                  _infoChip(Icons.update, 'Updated', formatDate(request['updatedAt'])),
                  _infoChip(
                    Icons.payments,
                    'Charge',
                    '₹${request['overallServiceCharge'] ?? 0}',
                  ),
                  if (approved)
                    _infoChip(Icons.verified, 'Approval', 'Digital locked'),
                ],
              ),
              const SizedBox(height: 16),
              _sectionTitle('Requester'),
              KeyValueGrid(
                item: {
                  'Name': requester['name'] ?? '-',
                  'Phone': requester['phone'] ?? '-',
                  'Type': requester['type'] ?? request['requesterType'],
                  'Address': requester['address'] ?? '-',
                  'Email': requester['email'],
                },
              ),
              if ('${request['billReferenceNo'] ?? ''}'.trim().isNotEmpty ||
                  billUrl.isNotEmpty) ...[
                const SizedBox(height: 16),
                _sectionTitle('Billing'),
                KeyValueGrid(
                  item: {
                    'Bill Ref': request['billReferenceNo'],
                    if (billUrl.isNotEmpty) 'Bill Image': 'Available',
                  },
                ),
                if (billUrl.isNotEmpty)
                  Align(
                    alignment: Alignment.centerLeft,
                    child: TextButton.icon(
                      onPressed: () => openExternalUrl(context, billUrl),
                      icon: const Icon(Icons.image),
                      label: const Text('Open Bill Image'),
                    ),
                  ),
              ],
              const SizedBox(height: 16),
              _sectionTitle('Products & Items'),
              if (products.isEmpty)
                const Text(
                  'No products on this request.',
                  style: TextStyle(color: Colors.white54),
                )
              else
                ...products.map(_productBlock),
              if (statusUpdates.isNotEmpty) ...[
                const SizedBox(height: 16),
                _sectionTitle('Status History'),
                ...statusUpdates.map(_statusUpdateTile),
              ],
              if (scUpdates.isNotEmpty) ...[
                const SizedBox(height: 16),
                _sectionTitle('Service Center Updates'),
                ...scUpdates.map(_statusUpdateTile),
              ],
            ],
          ),
        ),
      ),
      actions: [
        if (widget.onOpenDocuments != null)
          TextButton.icon(
            onPressed: widget.onOpenDocuments,
            icon: const Icon(Icons.picture_as_pdf),
            label: const Text('Documents'),
          ),
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Close'),
        ),
      ],
    );
  }

  Widget _productBlock(Map<String, dynamic> product) {
    final items = normalizeItems(product['items']);
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: const Color(0xFF111827),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            '${product['productName'] ?? 'Product'}  ${product['modelNo'] ?? product['model'] ?? ''}',
            style: const TextStyle(fontWeight: FontWeight.w800),
          ),
          Text(
            '${product['companyName'] ?? '-'} • Qty ${product['quantity'] ?? items.length}',
            style: const TextStyle(color: Colors.white60, fontSize: 12),
          ),
          const SizedBox(height: 8),
          for (final item in items) ...[
            const Divider(height: 16),
            Row(
              children: [
                Expanded(
                  child: Text(
                    '${item['serialNumber'] ?? 'No serial'}',
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                ),
                StatusChip('${item['status'] ?? request['status'] ?? '-'}'),
              ],
            ),
            const SizedBox(height: 6),
            Text(
              '${item['problemDescription'] ?? 'No problem description.'}',
              style: const TextStyle(color: Colors.white70),
            ),
            const SizedBox(height: 6),
            Wrap(
              spacing: 8,
              runSpacing: 6,
              children: [
                _miniBadge(
                  item['inWarranty'] == true ? 'In Warranty' : 'Out of Warranty',
                ),
                if (item['serviceCenterStatus'] != null)
                  _miniBadge(labelize('${item['serviceCenterStatus']}')),
                if ((item['serviceCharge'] ?? 0) != 0)
                  _miniBadge('₹${item['serviceCharge']}'),
              ],
            ),
          ],
        ],
      ),
    );
  }

  Widget _statusUpdateTile(Map<String, dynamic> update) {
    final details = update['details'] is Map
        ? Map<String, dynamic>.from(update['details'] as Map)
        : <String, dynamic>{};
    final detailText = details.entries
        .where((e) => '${e.value}'.trim().isNotEmpty)
        .map((e) => '${labelize(e.key)}: ${e.value}')
        .join(' • ');
    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: const CircleAvatar(
        backgroundColor: Color(0x22DC2626),
        child: Icon(Icons.history, color: Colors.redAccent, size: 18),
      ),
      title: Text(labelize('${update['status'] ?? '-'}')),
      subtitle: Text(
        [
          formatDate(update['updatedAt']),
          if (detailText.isNotEmpty) detailText,
          if ('${update['notes'] ?? ''}'.trim().isNotEmpty) '${update['notes']}',
        ].join('\n'),
      ),
      isThreeLine: detailText.isNotEmpty,
    );
  }

  Widget _infoChip(IconData icon, String label, String value) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(
        color: panelSoft,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: border),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 14, color: Colors.white54),
          const SizedBox(width: 6),
          Text(
            '$label: $value',
            style: const TextStyle(fontSize: 12),
          ),
        ],
      ),
    );
  }

  Widget _miniBadge(String text) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: panelSoft,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: border),
      ),
      child: Text(text, style: const TextStyle(fontSize: 11)),
    );
  }

  Widget _sectionTitle(String title) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Text(
        title,
        style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
      ),
    );
  }
}

class OnSiteRequestDetailsDialog extends StatelessWidget {
  const OnSiteRequestDetailsDialog({super.key, required this.request});

  final Map<String, dynamic> request;

  @override
  Widget build(BuildContext context) {
    final logs = normalizeItems(request['logs'])
      ..sort(
        (a, b) =>
            '${b['updatedAt'] ?? ''}'.compareTo('${a['updatedAt'] ?? ''}'),
      );
    return AlertDialog(
      title: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('On-Site Details'),
                Text(
                  '${request['ticketId'] ?? '-'}',
                  style: const TextStyle(fontSize: 14, color: Colors.white60),
                ),
              ],
            ),
          ),
          StatusChip('${request['status'] ?? '-'}'),
        ],
      ),
      content: SizedBox(
        width: 680,
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              KeyValueGrid(
                item: {
                  'Customer': valueOf(request, 'customerDetails.name'),
                  'Phone': valueOf(request, 'customerDetails.phone'),
                  'Alternate': valueOf(request, 'customerDetails.alternatePhone'),
                  'Address': valueOf(request, 'customerDetails.address'),
                  'Pincode': valueOf(request, 'customerDetails.pincode'),
                  'Product': valueOf(request, 'productDetails.name'),
                  'Model': valueOf(request, 'productDetails.model'),
                  'Serial': valueOf(request, 'productDetails.serialNumber'),
                  'Issue':
                      valueOf(request, 'productDetails.problemDescription') ??
                      request['problemDescription'],
                  'Engineer': valueOf(request, 'assignmentDetails.engineerName'),
                  'Visit': formatDate(
                    valueOf(request, 'assignmentDetails.expectedVisitAt'),
                  ),
                  'Escalation': request['escalatedToRma'],
                },
                maxEntries: null,
              ),
              if (logs.isNotEmpty) ...[
                const SizedBox(height: 16),
                const Text(
                  'Activity Log',
                  style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
                ),
                const SizedBox(height: 8),
                ...logs.map(
                  (log) => ListTile(
                    contentPadding: EdgeInsets.zero,
                    leading: const Icon(Icons.timeline, color: Colors.white54),
                    title: Text(labelize('${log['status'] ?? '-'}')),
                    subtitle: Text(
                      [
                        formatDate(log['updatedAt']),
                        if ('${log['notes'] ?? ''}'.trim().isNotEmpty)
                          '${log['notes']}',
                      ].join(' • '),
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Close'),
        ),
      ],
    );
  }
}

class DailyReportDialog extends StatefulWidget {
  const DailyReportDialog({super.key, required this.api});

  final ApiClient api;

  @override
  State<DailyReportDialog> createState() => _DailyReportDialogState();
}

class _DailyReportDialogState extends State<DailyReportDialog> {
  bool loading = true;
  String? error;
  List<Map<String, dynamic>> newRequests = [];
  List<Map<String, dynamic>> todaysUpdates = [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      loading = true;
      error = null;
    });
    try {
      final result = await widget.api.request(
        'GET',
        '/api/firm-admin/reports/daily',
      );
      final data = result.data is Map
          ? Map<String, dynamic>.from(result.data as Map)
          : <String, dynamic>{};
      newRequests = normalizeItems(data['newRequests']);
      todaysUpdates = normalizeItems(data['todaysUpdates']);
    } catch (e) {
      error = e.toString();
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text("Today's Report"),
      content: SizedBox(
        width: 640,
        height: 480,
        child: loading
            ? const Center(child: CircularProgressIndicator())
            : error != null
            ? Center(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(error!, textAlign: TextAlign.center),
                    const SizedBox(height: 12),
                    FilledButton(onPressed: _load, child: const Text('Retry')),
                  ],
                ),
              )
            : ListView(
                children: [
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      StatTile(
                        label: 'New RMAs',
                        value: '${newRequests.length}',
                        color: Colors.blueAccent,
                      ),
                      StatTile(
                        label: 'Status Updates',
                        value: '${todaysUpdates.length}',
                        color: Colors.orangeAccent,
                      ),
                    ],
                  ),
                  const SizedBox(height: 16),
                  const Text(
                    'New Requests Today',
                    style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
                  ),
                  const SizedBox(height: 8),
                  if (newRequests.isEmpty)
                    const Text(
                      'No new requests today.',
                      style: TextStyle(color: Colors.white54),
                    )
                  else
                    ...newRequests.map(
                      (item) => Card(
                        child: ListTile(
                          title: Text('${item['rmaCode'] ?? '-'}'),
                          subtitle: Text(
                            '${item['customerName'] ?? '-'} • ${item['productsSummary'] ?? '-'}',
                          ),
                        ),
                      ),
                    ),
                  const SizedBox(height: 16),
                  const Text(
                    "Today's Status Updates",
                    style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
                  ),
                  const SizedBox(height: 8),
                  if (todaysUpdates.isEmpty)
                    const Text(
                      'No status updates today.',
                      style: TextStyle(color: Colors.white54),
                    )
                  else
                    ...todaysUpdates.map(
                      (item) => Card(
                        child: ListTile(
                          title: Text(
                            '${item['rmaCode'] ?? '-'} • ${labelize('${item['newStatus'] ?? '-'}')}',
                          ),
                          subtitle: Text(
                            [
                              '${item['productName'] ?? '-'}',
                              '${item['serialNumber'] ?? '-'}',
                              'by ${item['updatedBy'] ?? '-'}',
                            ].join(' • '),
                          ),
                        ),
                      ),
                    ),
                ],
              ),
      ),
      actions: [
        TextButton(onPressed: _load, child: const Text('Refresh')),
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Close'),
        ),
      ],
    );
  }
}

class CompanyCommonDetailsDialog extends StatefulWidget {
  const CompanyCommonDetailsDialog({
    super.key,
    required this.api,
    required this.company,
  });

  final ApiClient api;
  final Map<String, dynamic> company;

  @override
  State<CompanyCommonDetailsDialog> createState() =>
      _CompanyCommonDetailsDialogState();
}

class _CompanyCommonDetailsDialogState
    extends State<CompanyCommonDetailsDialog> {
  static const statuses = [
    'in_for_service',
    'gone_for_service',
    'in_house_repair',
    'back_from_service',
    'same_day_replacement',
    'rejected_for_service',
    'closed',
  ];

  bool loading = true;
  bool saving = false;
  Map<String, dynamic> details = {};
  String selectedStatus = 'gone_for_service';
  final fieldKey = TextEditingController();
  final fieldValue = TextEditingController();

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    fieldKey.dispose();
    fieldValue.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => loading = true);
    try {
      final result = await widget.api.request(
        'GET',
        '/api/firm-admin/companies/${recordId(widget.company)}/common-details',
      );
      details = result.data is Map
          ? Map<String, dynamic>.from(result.data as Map)
          : <String, dynamic>{};
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Future<void> _save() async {
    final key = fieldKey.text.trim();
    final value = fieldValue.text.trim();
    if (key.isEmpty || value.isEmpty) {
      showSnack(context, 'Field name and value are required.', error: true);
      return;
    }
    setState(() => saving = true);
    try {
      await widget.api.request(
        'POST',
        '/api/firm-admin/companies/${recordId(widget.company)}/common-details',
        body: {
          'status': selectedStatus,
          'details': {key: value},
        },
      );
      fieldKey.clear();
      fieldValue.clear();
      if (mounted) showSnack(context, 'Common detail saved.');
      await _load();
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final statusMap = details[selectedStatus] is Map
        ? Map<String, dynamic>.from(details[selectedStatus] as Map)
        : <String, dynamic>{};

    return AlertDialog(
      title: Text('Common Details • ${widget.company['name'] ?? 'Company'}'),
      content: SizedBox(
        width: 560,
        child: loading
            ? const SizedBox(
                height: 180,
                child: Center(child: CircularProgressIndicator()),
              )
            : SingleChildScrollView(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const Text(
                      'Saved suggestions used when updating item statuses for this brand.',
                      style: TextStyle(color: Colors.white60),
                    ),
                    const SizedBox(height: 12),
                    DropdownButtonFormField<String>(
                      key: ValueKey(selectedStatus),
                      initialValue: selectedStatus,
                      decoration: const InputDecoration(labelText: 'Status'),
                      items: statuses
                          .map(
                            (s) => DropdownMenuItem(
                              value: s,
                              child: Text(labelize(s)),
                            ),
                          )
                          .toList(),
                      onChanged: (value) => setState(
                        () => selectedStatus = value ?? selectedStatus,
                      ),
                    ),
                    const SizedBox(height: 12),
                    if (statusMap.isEmpty)
                      const Text(
                        'No saved details for this status yet.',
                        style: TextStyle(color: Colors.white54),
                      )
                    else
                      ...statusMap.entries.map((entry) {
                        final values = entry.value is List
                            ? (entry.value as List).join(', ')
                            : '${entry.value}';
                        return ListTile(
                          contentPadding: EdgeInsets.zero,
                          title: Text(labelize(entry.key)),
                          subtitle: Text(values),
                        );
                      }),
                    const Divider(height: 24),
                    const Text(
                      'Add Suggestion',
                      style: TextStyle(fontWeight: FontWeight.w700),
                    ),
                    const SizedBox(height: 8),
                    TextField(
                      controller: fieldKey,
                      decoration: const InputDecoration(
                        labelText: 'Field name',
                        hintText: 'e.g. serviceCenterName, reason',
                      ),
                    ),
                    const SizedBox(height: 8),
                    TextField(
                      controller: fieldValue,
                      decoration: const InputDecoration(
                        labelText: 'Value',
                        hintText: 'Suggestion text',
                      ),
                    ),
                  ],
                ),
              ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Close'),
        ),
        FilledButton(
          onPressed: saving || loading ? null : _save,
          child: Text(saving ? 'Saving...' : 'Save Suggestion'),
        ),
      ],
    );
  }
}

class SessionBanners extends StatelessWidget {
  const SessionBanners({super.key, required this.session});

  final UserSession session;

  @override
  Widget build(BuildContext context) {
    final banners = <Widget>[];
    if (session.masterOverride) {
      banners.add(
        _banner(
          color: Colors.amber.shade800,
          icon: Icons.admin_panel_settings,
          text: session.impersonatedByName == null
              ? 'Master override login active.'
              : 'Master override by ${session.impersonatedByName}.',
        ),
      );
    }
    if (session.isGracePeriod) {
      banners.add(
        _banner(
          color: Colors.red.shade800,
          icon: Icons.warning_amber,
          text: session.gracePeriodEndDate == null
              ? 'Subscription grace period active.'
              : 'Grace period ends ${formatDate(session.gracePeriodEndDate)}.',
        ),
      );
    }
    if (banners.isEmpty) return const SizedBox.shrink();
    return Column(children: banners);
  }

  Widget _banner({
    required Color color,
    required IconData icon,
    required String text,
  }) {
    return Container(
      width: double.infinity,
      color: color,
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
      child: Row(
        children: [
          Icon(icon, size: 16, color: Colors.white),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              text,
              style: const TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class CollectionsReportDialog extends StatefulWidget {
  const CollectionsReportDialog({super.key, required this.api});

  final ApiClient api;

  @override
  State<CollectionsReportDialog> createState() =>
      _CollectionsReportDialogState();
}

class _CollectionsReportDialogState extends State<CollectionsReportDialog> {
  bool loading = true;
  String? error;
  Map<String, dynamic> report = {};

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      loading = true;
      error = null;
    });
    try {
      final result = await widget.api.request(
        'GET',
        '/api/firm-admin/reports/collections',
      );
      report = result.data is Map
          ? Map<String, dynamic>.from(result.data as Map)
          : <String, dynamic>{};
    } catch (e) {
      error = e.toString();
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final payments = normalizeItems(report['payments']);
    final customers = normalizeItems(report['byCustomer']);
    return AlertDialog(
      title: const Text('Service Charge Collections'),
      content: SizedBox(
        width: 680,
        height: 480,
        child: loading
            ? const Center(child: CircularProgressIndicator())
            : error != null
            ? Center(child: Text(error!))
            : ListView(
                children: [
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      StatTile(
                        label: 'Collected',
                        value: '₹${report['totalCollected'] ?? 0}',
                        color: Colors.greenAccent,
                      ),
                      StatTile(
                        label: 'Payments',
                        value: '${report['paymentCount'] ?? 0}',
                        color: Colors.blueAccent,
                      ),
                      StatTile(
                        label: 'Customers',
                        value: '${customers.length}',
                        color: Colors.orangeAccent,
                      ),
                    ],
                  ),
                  const SizedBox(height: 16),
                  const Text(
                    'By Customer',
                    style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
                  ),
                  const SizedBox(height: 8),
                  if (customers.isEmpty)
                    const Text(
                      'No collections yet.',
                      style: TextStyle(color: Colors.white54),
                    )
                  else
                    ...customers.map(
                      (c) => Card(
                        child: ListTile(
                          title: Text('${c['customerName'] ?? '-'}'),
                          subtitle: Text('${c['phone'] ?? '-'}'),
                          trailing: Text(
                            '₹${c['total'] ?? 0}',
                            style: const TextStyle(
                              color: Colors.greenAccent,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                        ),
                      ),
                    ),
                  const SizedBox(height: 16),
                  const Text(
                    'Payment Ledger',
                    style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
                  ),
                  const SizedBox(height: 8),
                  ...payments.map(
                    (p) => Card(
                      child: ListTile(
                        title: Text(
                          '${p['rmaCode'] ?? '-'} • ₹${p['amount'] ?? 0}',
                        ),
                        subtitle: Text(
                          [
                            '${p['customerName'] ?? '-'}',
                            labelize('${p['paymentMode'] ?? ''}'),
                            formatDate(p['collectedAt']),
                          ].join(' • '),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
      ),
      actions: [
        TextButton(onPressed: _load, child: const Text('Refresh')),
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Close'),
        ),
      ],
    );
  }
}
