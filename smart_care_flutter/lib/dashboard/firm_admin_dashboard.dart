part of '../main.dart';

// ignore_for_file: curly_braces_in_flow_control_structures, unnecessary_string_interpolations

class FirmAdminDashboardScreen extends StatefulWidget {
  const FirmAdminDashboardScreen({
    super.key,
    required this.api,
    required this.session,
    required this.onLogout,
    this.employeeMode = false,
  });

  final ApiClient api;
  final UserSession session;
  final Future<void> Function() onLogout;
  final bool employeeMode;

  @override
  State<FirmAdminDashboardScreen> createState() =>
      _FirmAdminDashboardScreenState();
}

class _FirmAdminDashboardScreenState extends State<FirmAdminDashboardScreen>
    with SingleTickerProviderStateMixin {
  late final TabController tabs;
  bool loading = true;
  String serviceSearch = '';
  String serviceStatus = 'all';
  String onSiteSearch = '';
  String onSiteStatus = 'all';
  String contactSearch = '';
  String productSearch = '';
  String companySearch = '';

  Map<String, dynamic>? firm;
  List<Map<String, dynamic>> employees = [];
  List<Map<String, dynamic>> engineers = [];
  List<Map<String, dynamic>> onSiteRequests = [];
  List<Map<String, dynamic>> products = [];
  List<Map<String, dynamic>> companies = [];
  List<Map<String, dynamic>> contacts = [];
  List<Map<String, dynamic>> serviceRequests = [];
  List<Map<String, dynamic>> deletionLogs = [];
  List<Map<String, dynamic>> transactions = [];
  List<Map<String, dynamic>> notifications = [];

  static const serviceStatuses = [
    'all',
    'in_for_service',
    'gone_for_service',
    'in_house_repair',
    'back_from_service',
    'same_day_replacement',
    'rejected_for_service',
    'closed',
  ];
  static const onSiteStatuses = [
    'all',
    'open',
    'assigned',
    'engineer_en_route',
    'work_in_progress',
    'on_hold',
    'closed',
    'cancelled',
  ];

  int get tabCount => widget.employeeMode ? 8 : 11;

  List<Tab> get dashboardTabs => widget.employeeMode
      ? const [
          Tab(text: 'Requests'),
          Tab(text: 'On-Site'),
          Tab(text: 'Contacts'),
          Tab(text: 'Products'),
          Tab(text: 'Companies'),
          Tab(text: 'Stock'),
          Tab(text: 'Tally'),
          Tab(text: 'Challans'),
        ]
      : const [
          Tab(text: 'Requests'),
          Tab(text: 'On-Site'),
          Tab(text: 'Stock'),
          Tab(text: 'Challans'),
          Tab(text: 'Billing'),
          Tab(text: 'Employees'),
          Tab(text: 'Contacts'),
          Tab(text: 'Products'),
          Tab(text: 'Companies'),
          Tab(text: 'Tally'),
          Tab(text: 'Deleted'),
        ];

  List<Widget> get dashboardPages => widget.employeeMode
      ? [
          _serviceRequestsTab(),
          _onSiteTab(),
          _contactsTab(),
          _productsTab(),
          _companiesTab(),
          _stockTab(),
          _moduleTab(tallyModule),
          _transportTab(),
        ]
      : [
          _serviceRequestsTab(),
          _onSiteTab(),
          _stockTab(),
          _transportTab(),
          _billingTab(),
          _employeesTab(),
          _contactsTab(),
          _productsTab(),
          _companiesTab(),
          _moduleTab(tallyModule),
          _deletionLogTab(),
        ];

  @override
  void initState() {
    super.initState();
    tabs = TabController(length: tabCount, vsync: this);
    fetchAll();
  }

  @override
  void dispose() {
    tabs.dispose();
    super.dispose();
  }

  Future<void> fetchAll() async {
    setState(() => loading = true);
    try {
      final results = await Future.wait([
        if (!widget.employeeMode)
          widget.api.request('GET', '/api/firm-admin/employees'),
        widget.api.request('GET', '/api/firm-admin/engineers'),
        widget.api.request('GET', '/api/on-site/requests'),
        widget.api.request('GET', '/api/firm-admin/products'),
        widget.api.request('GET', '/api/firm-admin/companies'),
        widget.api.request('GET', '/api/firm-admin/contacts'),
        widget.api.request('GET', '/api/employee/service-requests'),
        if (!widget.employeeMode)
          widget.api.request('GET', '/api/firm-admin/deleted-logs'),
        if (!widget.employeeMode)
          widget.api.request('GET', '/api/firm-admin/transactions'),
        if (!widget.employeeMode)
          widget.api.request('GET', '/api/firm-admin/notifications'),
        if (widget.session.firmId != null)
          widget.api.request('GET', '/api/firms/${widget.session.firmId}'),
      ]);
      var index = 0;
      employees = widget.employeeMode
          ? []
          : normalizeItems(results[index++].data);
      engineers = normalizeItems(results[index++].data);
      onSiteRequests = normalizeItems(results[index++].data);
      products = normalizeItems(results[index++].data);
      companies = normalizeItems(results[index++].data);
      contacts = normalizeItems(results[index++].data);
      serviceRequests = normalizeItems(results[index++].data)
        ..sort(
          (a, b) =>
              '${b['updatedAt'] ?? ''}'.compareTo('${a['updatedAt'] ?? ''}'),
        );
      deletionLogs = widget.employeeMode
          ? []
          : normalizeItems(results[index++].data);
      transactions = widget.employeeMode
          ? []
          : normalizeItems(results[index++].data);
      notifications = widget.employeeMode
          ? []
          : normalizeItems(results[index++].data);
      if (results.length > index &&
          results[index].data is Map<String, dynamic>) {
        firm = Map<String, dynamic>.from(
          results[index].data as Map<String, dynamic>,
        );
      }
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Future<void> _send(
    String method,
    String path, {
    Object? body,
    String success = 'Updated successfully.',
    bool refresh = true,
  }) async {
    try {
      await widget.api.request(method, path, body: body);
      if (mounted) showSnack(context, success);
      if (refresh) await fetchAll();
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    }
  }

  List<Map<String, dynamic>> get filteredServices {
    final query = serviceSearch.toLowerCase().trim();
    return serviceRequests.where((request) {
      final statusOk =
          serviceStatus == 'all' || request['status'] == serviceStatus;
      if (!statusOk) return false;
      if (query.isEmpty) return true;
      return jsonEncode(request).toLowerCase().contains(query);
    }).toList();
  }

  List<Map<String, dynamic>> get filteredOnSite {
    final query = onSiteSearch.toLowerCase().trim();
    return onSiteRequests.where((request) {
      final statusOk =
          onSiteStatus == 'all' || request['status'] == onSiteStatus;
      if (!statusOk) return false;
      if (query.isEmpty) return true;
      return jsonEncode(request).toLowerCase().contains(query);
    }).toList();
  }

  List<Map<String, dynamic>> filteredBy(
    List<Map<String, dynamic>> data,
    String query,
  ) {
    final lower = query.toLowerCase().trim();
    if (lower.isEmpty) return data;
    return data
        .where((item) => jsonEncode(item).toLowerCase().contains(lower))
        .toList();
  }

  @override
  Widget build(BuildContext context) {
    final unread = notifications.where((n) => n['isRead'] != true).length;
    return Scaffold(
      appBar: AppBar(
        backgroundColor: bg,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              widget.employeeMode
                  ? 'Employee Dashboard'
                  : 'Firm Admin Dashboard',
              style: const TextStyle(fontWeight: FontWeight.w900),
            ),
            Text(
              '${firm?['name'] ?? widget.session.firmName ?? 'Firm'} - Welcome, ${widget.session.name}',
              style: const TextStyle(fontSize: 12, color: Colors.white60),
            ),
          ],
        ),
        actions: [
          IconButton(
            onPressed: loading ? null : fetchAll,
            icon: loading
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.refresh),
          ),
          if (!widget.employeeMode)
            IconButton(
              onPressed: _notificationsDialog,
              icon: Badge(
                label: Text('$unread'),
                isLabelVisible: unread > 0,
                child: const Icon(Icons.notifications),
              ),
            ),
          IconButton(
            onPressed: () => _profileDialog(context),
            icon: const Icon(Icons.settings),
          ),
          IconButton(
            onPressed: widget.onLogout,
            icon: const Icon(Icons.logout),
          ),
        ],
        bottom: TabBar(
          controller: tabs,
          isScrollable: true,
          indicatorColor: red,
          tabs: dashboardTabs,
        ),
      ),
      body: RefreshIndicator(
        onRefresh: fetchAll,
        child: Column(
          children: [
            SessionBanners(session: widget.session),
            _summaryStrip(),
            Expanded(
              child: TabBarView(controller: tabs, children: dashboardPages),
            ),
          ],
        ),
      ),
    );
  }

  Widget _summaryStrip() {
    final pendingRequests = serviceRequests
        .where(
          (r) => ![
            'closed',
            'rejected_for_service',
            'same_day_replacement',
          ].contains(r['status']),
        )
        .length;
    return SizedBox(
      height: 92,
      child: ListView(
        padding: const EdgeInsets.all(12),
        scrollDirection: Axis.horizontal,
        children: [
          StatTile(
            label: 'Service Requests',
            value: '${serviceRequests.length}',
            color: Colors.redAccent,
          ),
          StatTile(
            label: 'Open RMAs',
            value: '$pendingRequests',
            color: Colors.amberAccent,
          ),
          StatTile(
            label: 'On-Site Jobs',
            value: '${onSiteRequests.length}',
            color: Colors.blueAccent,
          ),
          StatTile(
            label: 'Employees',
            value: '${employees.length}',
            color: Colors.greenAccent,
          ),
          StatTile(
            label: 'Products',
            value: '${products.length}',
            color: Colors.purpleAccent,
          ),
          StatTile(
            label: 'Contacts',
            value: '${contacts.length}',
            color: Colors.tealAccent,
          ),
        ],
      ),
    );
  }

  Widget _serviceRequestsTab() {
    return _pagedList(
      header: _toolbar(
        title: 'Service Requests',
        searchHint: 'Search RMA, phone, model, serial...',
        searchValue: serviceSearch,
        onSearch: (value) => setState(() => serviceSearch = value),
        dropdownValue: serviceStatus,
        dropdownValues: serviceStatuses,
        onDropdown: (value) => setState(() => serviceStatus = value ?? 'all'),
        actions: [
          OutlinedButton.icon(
            onPressed: _collectionsReportDialog,
            icon: const Icon(Icons.payments),
            label: const Text('Collections'),
          ),
          OutlinedButton.icon(
            onPressed: _dailyReportDialog,
            icon: const Icon(Icons.today),
            label: const Text("Today's Report"),
          ),
          OutlinedButton.icon(
            onPressed: _exportServices,
            icon: const Icon(Icons.download),
            label: const Text('Export'),
          ),
          FilledButton.icon(
            onPressed: _createServiceRequest,
            icon: const Icon(Icons.add),
            label: const Text('New Request'),
          ),
        ],
      ),
      items: filteredServices,
      empty: 'No service requests found.',
      itemBuilder: (request) {
        final locked = request['digitalApproval'] != null;
        return _recordCard(
          icon: Icons.assignment,
          title: '${request['rmaCode'] ?? 'RMA'}',
          subtitle:
              '${valueOf(request, 'requesterInfo.name') ?? '-'} • ${valueOf(request, 'requesterInfo.phone') ?? '-'}',
          chips: [
            '${request['status'] ?? '-'}',
            '${formatDate(request['createdAt'])}',
          ],
          fields: {
            'Products': _productSummary(request),
            'Updated': formatDate(request['updatedAt']),
            'Collect':
                '₹${valueOf(request, 'collectible.balanceDue') ?? valueOf(request, 'collectible.amountDue') ?? request['overallServiceCharge'] ?? 0}',
          },
          actions: [
            IconButton(
              onPressed: () => _documentDialog(request),
              icon: const Icon(Icons.print),
              tooltip: 'Documents',
            ),
            IconButton(
              onPressed: () => _serviceDetailsDialog(request),
              icon: const Icon(Icons.visibility),
              tooltip: 'View',
            ),
            IconButton(
              onPressed: locked ? null : () => _editServiceRequest(request),
              icon: const Icon(Icons.edit),
              tooltip: locked ? 'Digitally approved' : 'Edit',
            ),
            IconButton(
              onPressed: () => _deleteServiceRequest(request),
              icon: const Icon(Icons.delete),
              tooltip: 'Delete',
            ),
            PopupMenuButton<String>(
              tooltip: 'Status actions',
              onSelected: (value) => _serviceStatusAction(value, request),
              itemBuilder: (context) => const [
                PopupMenuItem(
                  value: 'item_update',
                  child: Text('Update Single Item Status'),
                ),
                PopupMenuItem(
                  value: 'edit_status_details',
                  child: Text('Edit Status Update Details'),
                ),
                PopupMenuItem(
                  value: 'send_otp',
                  child: Text('Send Digital Approval OTP'),
                ),
                PopupMenuItem(
                  value: 'batch_update',
                  child: Text('Batch Status Update'),
                ),
                PopupMenuItem(
                  value: 'resend',
                  child: Text('Resend WhatsApp Notification'),
                ),
                PopupMenuItem(
                  value: 'bulk_pdfs',
                  child: Text('Refresh PDFs for Contact'),
                ),
              ],
            ),
          ],
        );
      },
    );
  }

  Widget _onSiteTab() {
    return _pagedList(
      header: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _toolbar(
            title: 'On-Site Service',
            searchHint: 'Search ticket, customer, engineer, pincode...',
            searchValue: onSiteSearch,
            onSearch: (value) => setState(() => onSiteSearch = value),
            dropdownValue: onSiteStatus,
            dropdownValues: onSiteStatuses,
            onDropdown: (value) =>
                setState(() => onSiteStatus = value ?? 'all'),
            actions: [
              FilledButton.icon(
                onPressed: _createOnSiteRequest,
                icon: const Icon(Icons.add),
                label: const Text('New On-Site Request'),
              ),
              FilledButton.icon(
                onPressed: _createEngineer,
                icon: const Icon(Icons.engineering),
                label: const Text('Enroll Engineer'),
              ),
            ],
          ),
          const SizedBox(height: 10),
          _engineerStrip(),
        ],
      ),
      items: filteredOnSite,
      empty: 'No on-site requests found.',
      itemBuilder: (request) => _recordCard(
        icon: Icons.home_repair_service,
        title: '${request['ticketId'] ?? request['_id'] ?? 'On-Site Job'}',
        subtitle:
            '${valueOf(request, 'customerDetails.name') ?? request['customerName'] ?? '-'} • ${valueOf(request, 'customerDetails.phone') ?? request['phone'] ?? '-'}',
        chips: [
          '${request['status'] ?? '-'}',
          '${request['assignedEngineerName'] ?? 'Unassigned'}',
        ],
        fields: {
          'Address':
              '${valueOf(request, 'customerDetails.address') ?? request['address'] ?? '-'}',
          'Product': '${valueOf(request, 'productDetails.name') ?? '-'}',
          'Serial': '${valueOf(request, 'productDetails.serialNumber') ?? '-'}',
        },
        actions: [
          IconButton(
            onPressed: () => _onSiteDetailsDialog(request),
            icon: const Icon(Icons.visibility),
          ),
          IconButton(
            onPressed: () => _editOnSiteRequest(request),
            icon: const Icon(Icons.edit),
          ),
          IconButton(
            onPressed: () => _assignEngineer(request),
            icon: const Icon(Icons.person_pin_circle),
          ),
          PopupMenuButton<String>(
            onSelected: (value) => _onSiteAction(value, request),
            itemBuilder: (context) => const [
              PopupMenuItem(value: 'status', child: Text('Update Status')),
              PopupMenuItem(value: 'otp', child: Text('Send Close OTP')),
              PopupMenuItem(value: 'close', child: Text('Close Job')),
              PopupMenuItem(value: 'escalate', child: Text('Escalate')),
            ],
          ),
        ],
      ),
    );
  }

  Widget _engineerStrip() {
    if (engineers.isEmpty) return const SizedBox.shrink();
    return SizedBox(
      height: 122,
      child: ListView.separated(
        scrollDirection: Axis.horizontal,
        itemCount: engineers.length,
        separatorBuilder: (_, _) => const SizedBox(width: 10),
        itemBuilder: (context, i) {
          final eng = engineers[i];
          return SizedBox(
            width: 260,
            child: Card(
              child: ListTile(
                leading: const Icon(Icons.engineering),
                title: Text(
                  '${eng['name'] ?? 'Engineer'}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                ),
                subtitle: Text(
                  '${eng['phone'] ?? '-'}\n${eng['area'] ?? ''} ${eng['pincode'] ?? ''}',
                  maxLines: 2,
                ),
                trailing: PopupMenuButton<String>(
                  onSelected: (value) {
                    if (value == 'edit') _editEngineer(eng);
                    if (value == 'toggle') _toggleEngineer(eng);
                    if (value == 'delete') _deleteEngineer(eng);
                  },
                  itemBuilder: (context) => [
                    const PopupMenuItem(value: 'edit', child: Text('Edit')),
                    PopupMenuItem(
                      value: 'toggle',
                      child: Text(
                        eng['status'] == 'active' ? 'Deactivate' : 'Activate',
                      ),
                    ),
                    const PopupMenuItem(value: 'delete', child: Text('Delete')),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }

  Widget _employeesTab() {
    return _pagedList(
      header: _simpleHeader('Employees', [
        FilledButton.icon(
          onPressed: _createEmployee,
          icon: const Icon(Icons.add),
          label: const Text('Add Employee'),
        ),
      ]),
      items: employees,
      empty: 'No employees found.',
      itemBuilder: (employee) => _recordCard(
        icon: Icons.badge,
        title: '${employee['name'] ?? 'Employee'}',
        subtitle: '${employee['email'] ?? '-'}',
        chips: [
          '${employee['status'] ?? '-'}',
          '${employee['role'] ?? 'employee'}',
        ],
        fields: {
          'Phone': employee['phone'],
          'Joined': formatDate(employee['createdAt']),
        },
        actions: [
          IconButton(
            onPressed: () => _editEmployee(employee),
            icon: const Icon(Icons.edit),
          ),
        ],
      ),
    );
  }

  Widget _contactsTab() {
    final data = filteredBy(contacts, contactSearch);
    return _pagedList(
      header: _toolbar(
        title: 'Contacts',
        searchHint: 'Search contacts...',
        searchValue: contactSearch,
        onSearch: (v) => setState(() => contactSearch = v),
        actions: [
          FilledButton.icon(
            onPressed: _createContact,
            icon: const Icon(Icons.add),
            label: const Text('Add Contact'),
          ),
        ],
      ),
      items: data,
      empty: 'No contacts found.',
      itemBuilder: (contact) => _recordCard(
        icon: Icons.contacts,
        title: '${contact['name'] ?? 'Contact'}',
        subtitle: '${contact['type'] ?? '-'}',
        chips: ['${contact['phone'] ?? '-'}'],
        fields: {'Email': contact['email'], 'Address': contact['address']},
        actions: [
          IconButton(
            onPressed: () => _editContact(contact),
            icon: const Icon(Icons.edit),
          ),
        ],
      ),
    );
  }

  Widget _productsTab() {
    final data = filteredBy(products, productSearch);
    return _pagedList(
      header: _toolbar(
        title: 'Products',
        searchHint: 'Search products...',
        searchValue: productSearch,
        onSearch: (v) => setState(() => productSearch = v),
        actions: [
          OutlinedButton.icon(
            onPressed: _createProductWithCompany,
            icon: const Icon(Icons.business),
            label: const Text('Product + Company'),
          ),
          FilledButton.icon(
            onPressed: _createProduct,
            icon: const Icon(Icons.add),
            label: const Text('Add Product'),
          ),
        ],
      ),
      items: data,
      empty: 'No products found.',
      itemBuilder: (product) => _recordCard(
        icon: Icons.inventory_2,
        title: '${product['name'] ?? product['productName'] ?? 'Product'}',
        subtitle: '${product['modelNo'] ?? product['model'] ?? '-'}',
        chips: [
          '${product['companyName'] ?? '-'}',
          '${product['category'] ?? '-'}',
        ],
        fields: {
          'Warranty': '${product['warranty'] ?? 0} months',
          'Service Charge': '₹${product['serviceCharge'] ?? 0}',
        },
        actions: [
          IconButton(
            onPressed: () => _editProduct(product),
            icon: const Icon(Icons.edit),
          ),
        ],
      ),
    );
  }

  Widget _companiesTab() {
    final data = filteredBy(companies, companySearch);
    return _pagedList(
      header: _toolbar(
        title: 'Companies',
        searchHint: 'Search companies...',
        searchValue: companySearch,
        onSearch: (v) => setState(() => companySearch = v),
        actions: [
          FilledButton.icon(
            onPressed: _createCompany,
            icon: const Icon(Icons.add),
            label: const Text('Add Company'),
          ),
        ],
      ),
      items: data,
      empty: 'No companies found.',
      itemBuilder: (company) => _recordCard(
        icon: Icons.apartment,
        title: '${company['name'] ?? 'Company'}',
        subtitle: '${company['email'] ?? '-'}',
        chips: ['${company['contact'] ?? company['phone'] ?? '-'}'],
        fields: {'Address': company['address'], 'Website': company['website']},
        actions: [
          IconButton(
            onPressed: () => _editCompany(company),
            icon: const Icon(Icons.edit),
            tooltip: 'Edit',
          ),
          IconButton(
            onPressed: () => _companyCommonDetailsDialog(company),
            icon: const Icon(Icons.tune),
            tooltip: 'Common Details',
          ),
        ],
      ),
    );
  }

  Widget _billingTab() {
    return _pagedList(
      header: _simpleHeader('Billing & History', const []),
      items: transactions,
      empty: 'No payment history found.',
      itemBuilder: (txn) => _recordCard(
        icon: Icons.payments,
        title: '${txn['systemTransactionId'] ?? txn['_id'] ?? 'Transaction'}',
        subtitle: formatDate(txn['createdAt']),
        chips: ['₹${txn['amount'] ?? '-'}', '${txn['paymentMode'] ?? '-'}'],
        fields: {
          'Duration': '${txn['durationMonths'] ?? '-'} months',
          'Receipt': txn['receiptUrl'] ?? 'Processing',
        },
      ),
    );
  }

  Widget _deletionLogTab() {
    return _pagedList(
      header: _simpleHeader('Deletion Log', const []),
      items: deletionLogs,
      empty: 'No deleted service requests found.',
      itemBuilder: (log) => _recordCard(
        icon: Icons.history,
        title: '${log['rmaCode'] ?? 'Deleted RMA'}',
        subtitle: '${log['requesterName'] ?? '-'}',
        chips: ['${log['deletedBy'] ?? '-'}'],
        fields: {'Deleted At': formatDate(log['deletedAt'])},
      ),
    );
  }

  Widget _moduleTab(ApiModule module) {
    return ModulePage(api: widget.api, module: module, session: widget.session);
  }

  Widget _stockTab() {
    return StockDashboardPage(
      api: widget.api,
      products: products,
      onChanged: fetchAll,
    );
  }

  Widget _transportTab() {
    return TransportChallanDashboardPage(api: widget.api);
  }

  Widget _pagedList({
    required Widget header,
    required List<Map<String, dynamic>> items,
    required String empty,
    required Widget Function(Map<String, dynamic>) itemBuilder,
  }) {
    if (loading && items.isEmpty)
      return const Center(child: CircularProgressIndicator());
    return ListView.separated(
      padding: const EdgeInsets.all(16),
      itemCount: items.length + 1,
      separatorBuilder: (_, _) => const SizedBox(height: 10),
      itemBuilder: (context, index) {
        if (index == 0) return header;
        if (items.isEmpty)
          return Center(
            child: Padding(
              padding: const EdgeInsets.all(32),
              child: Text(empty, style: const TextStyle(color: Colors.white60)),
            ),
          );
        return itemBuilder(items[index - 1]);
      },
    );
  }

  Widget _toolbar({
    required String title,
    required String searchHint,
    required String searchValue,
    required ValueChanged<String> onSearch,
    String? dropdownValue,
    List<String> dropdownValues = const [],
    ValueChanged<String?>? onDropdown,
    List<Widget> actions = const [],
  }) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _simpleHeader(title, actions),
        const SizedBox(height: 12),
        Wrap(
          spacing: 10,
          runSpacing: 10,
          children: [
            SizedBox(
              width: 340,
              child: TextField(
                decoration: InputDecoration(
                  prefixIcon: const Icon(Icons.search),
                  labelText: searchHint,
                ),
                onChanged: onSearch,
              ),
            ),
            if (dropdownValue != null)
              SizedBox(
                width: 220,
                child: DropdownButtonFormField<String>(
                  initialValue: dropdownValue,
                  decoration: const InputDecoration(labelText: 'Status'),
                  items: dropdownValues
                      .map(
                        (v) => DropdownMenuItem(
                          value: v,
                          child: Text(labelize(v)),
                        ),
                      )
                      .toList(),
                  onChanged: onDropdown,
                ),
              ),
          ],
        ),
      ],
    );
  }

  Widget _simpleHeader(String title, List<Widget> actions) {
    return Row(
      children: [
        Expanded(
          child: Text(
            title,
            style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w900),
          ),
        ),
        Wrap(spacing: 8, children: actions),
      ],
    );
  }

  Widget _recordCard({
    required IconData icon,
    required String title,
    String? subtitle,
    List<String> chips = const [],
    Map<String, dynamic> fields = const {},
    List<Widget> actions = const [],
  }) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                CircleAvatar(
                  backgroundColor: red.withValues(alpha: .15),
                  child: Icon(icon, color: Colors.redAccent),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        title,
                        style: const TextStyle(
                          fontSize: 17,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                      if (subtitle != null)
                        Text(
                          subtitle,
                          style: const TextStyle(color: Colors.white60),
                        ),
                    ],
                  ),
                ),
                Wrap(
                  spacing: 6,
                  children: chips
                      .where((c) => c.trim().isNotEmpty && c != 'null')
                      .map(StatusChip.new)
                      .toList(),
                ),
              ],
            ),
            if (fields.isNotEmpty) ...[
              const SizedBox(height: 12),
              KeyValueGrid(item: fields),
            ],
            if (actions.isNotEmpty) ...[
              const Divider(height: 22),
              Wrap(spacing: 8, runSpacing: 8, children: actions),
            ],
          ],
        ),
      ),
    );
  }

  String _productSummary(Map<String, dynamic> request) {
    final list = request['servicedProducts'];
    if (list is! List || list.isEmpty) return '-';
    final first = list.first;
    if (first is Map) {
      return '${first['productName'] ?? 'Product'}${list.length > 1 ? ' (+${list.length - 1} more)' : ''}';
    }
    return '${list.length} products';
  }

  Future<void> _createServiceRequest() async {
    final body = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (_) => ProductRequestDialog(
        api: widget.api,
        module: serviceRequestsModule,
        session: widget.session,
      ),
    );
    if (body != null)
      await _send(
        'POST',
        '/api/employee/service-requests',
        body: body,
        success: 'Service request created.',
      );
  }

  Future<void> _editServiceRequest(Map<String, dynamic> request) async {
    final body = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (_) => ProductRequestDialog(
        api: widget.api,
        module: serviceRequestsModule,
        session: widget.session,
        initialItem: request,
      ),
    );
    if (body != null)
      await _send(
        'PUT',
        '/api/employee/service-requests/${recordId(request)}',
        body: body,
        success: 'Service request updated.',
      );
  }

  Future<void> _deleteServiceRequest(Map<String, dynamic> request) async {
    final ok = await _confirm('Delete ${request['rmaCode']} permanently?');
    if (ok)
      await _send(
        'DELETE',
        '/api/firm-admin/service-requests/${recordId(request)}',
        success: 'Service request deleted.',
      );
  }

  Future<void> _serviceStatusAction(
    String action,
    Map<String, dynamic> request,
  ) async {
    if (action == 'resend') {
      await _send(
        'POST',
        '/api/employee/service-requests/${recordId(request)}/resend-notification',
        body: {},
        success: 'Notification resent.',
      );
      return;
    }
    if (action == 'bulk_pdfs') {
      final contactId =
          '${request['contactId'] ?? valueOf(request, 'requesterInfo.contactId') ?? ''}';
      if (contactId.isEmpty) {
        showSnack(context, 'This request has no linked contact.', error: true);
        return;
      }
      await _send(
        'POST',
        '/api/employee/service-requests/bulk-update-pdfs',
        body: {'contactId': contactId, 'currentServiceId': recordId(request)},
        success: 'PDFs refreshed for this contact.',
      );
      return;
    }
    if (action == 'edit_status_details') {
      await _editStatusUpdateDetails(request);
      return;
    }
    final serials = _serialNumbers(request);
    if (serials.isEmpty) {
      showSnack(
        context,
        'No serial numbers found in this request.',
        error: true,
      );
      return;
    }
    if (action == 'send_otp') {
      await _send(
        'POST',
        '/api/employee/service-requests/${recordId(request)}/send-otp',
        body: {'serialNumbers': serials},
        success: 'OTP sent.',
      );
      return;
    }
    if (action == 'item_update') {
      final item = await _chooseServiceItem(request);
      if (item == null) return;
      final serial = '${item['serialNumber']}';
      final result = await _singleItemStatusDialog(request, item);
      if (result != null) {
        await _send(
          'PATCH',
          '/api/employee/service-requests/${recordId(request)}/items/${Uri.encodeComponent(serial)}/status',
          body: result,
          success: 'Item status updated.',
        );
      }
      return;
    }
    final result = await _statusUpdateDialog(serials);
    if (result != null) {
      await _send(
        'POST',
        '/api/employee/service-requests/${recordId(request)}/batch-status-update',
        body: result,
        success: 'Status updated.',
      );
    }
  }

  Future<void> _editStatusUpdateDetails(Map<String, dynamic> request) async {
    final updates = normalizeItems(request['statusUpdates'])
        .where((update) => recordId(update).isNotEmpty || '${update['id'] ?? ''}'.isNotEmpty)
        .toList();
    if (updates.isEmpty) {
      showSnack(context, 'No status updates found to edit.', error: true);
      return;
    }
    final selected = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (context) => SimpleDialog(
        title: const Text('Select Status Update'),
        children: updates
            .map(
              (update) => SimpleDialogOption(
                onPressed: () => Navigator.pop(context, update),
                child: Text(
                  '${labelize('${update['status'] ?? '-'}')} - ${formatDate(update['updatedAt'])}',
                ),
              ),
            )
            .toList(),
      ),
    );
    if (selected == null) return;

    final details = selected['details'] is Map
        ? Map<String, dynamic>.from(selected['details'] as Map)
        : <String, dynamic>{};
    final notes = TextEditingController(
      text:
          '${details['notes'] ?? details['remarks'] ?? selected['notes'] ?? ''}',
    );
    final serviceCenter = TextEditingController(
      text: '${details['serviceCenterName'] ?? details['to'] ?? ''}',
    );
    final tracking = TextEditingController(
      text: '${details['trackingNumber'] ?? details['challanNumber'] ?? ''}',
    );
    final repairCost = TextEditingController(
      text: '${details['repairCost'] ?? details['serviceCharge'] ?? ''}',
    );
    final newSerial = TextEditingController(
      text:
          '${details['newSerialNumber'] ?? details['newSerial'] ?? details['replacementSerialNumber'] ?? ''}',
    );
    final itemSerial = TextEditingController(
      text: '${details['item'] ?? details['serialNumber'] ?? ''}',
    );

    final body = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Edit ${labelize('${selected['status'] ?? 'Status'}')}'),
        content: SizedBox(
          width: 540,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  controller: itemSerial,
                  decoration: const InputDecoration(labelText: 'Item Serial'),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: serviceCenter,
                  decoration: const InputDecoration(
                    labelText: 'Service Center / To',
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: tracking,
                  decoration: const InputDecoration(
                    labelText: 'Tracking / Challan No.',
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: repairCost,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(labelText: 'Repair Cost'),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: newSerial,
                  decoration: const InputDecoration(
                    labelText: 'New / Replacement Serial',
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: notes,
                  maxLines: 3,
                  decoration: const InputDecoration(labelText: 'Notes'),
                ),
              ],
            ),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, {
              'details': {
                ...details,
                'item': itemSerial.text.trim(),
                'serialNumber': itemSerial.text.trim(),
                'serviceCenterName': serviceCenter.text.trim(),
                'to': serviceCenter.text.trim(),
                'trackingNumber': tracking.text.trim(),
                'challanNumber': tracking.text.trim(),
                'repairCost': num.tryParse(repairCost.text.trim()) ?? 0,
                'newSerialNumber': newSerial.text.trim(),
                'notes': notes.text.trim(),
                'remarks': notes.text.trim(),
              },
            }),
            child: const Text('Save'),
          ),
        ],
      ),
    );
    if (body == null) return;
    final updateId = '${selected['id'] ?? selected['_id'] ?? ''}';
    if (updateId.isEmpty) {
      showSnack(context, 'Selected status update has no ID.', error: true);
      return;
    }
    await _send(
      'PUT',
      '/api/employee/service-requests/${recordId(request)}/status/$updateId',
      body: body,
      success: 'Status update details saved.',
    );
  }

  Future<Map<String, dynamic>?> _chooseServiceItem(
    Map<String, dynamic> request,
  ) async {
    final items = <Map<String, dynamic>>[];
    final products = request['servicedProducts'];
    if (products is List) {
      for (final product in products) {
        if (product is Map && product['items'] is List) {
          for (final raw in product['items'] as List) {
            if (raw is Map) {
              items.add({
                ...raw.cast<String, dynamic>(),
                'productName': product['productName'],
                'modelNo': product['modelNo'],
                'companyId': product['companyId'],
                'companyName': product['companyName'],
              });
            }
          }
        }
      }
    }
    if (items.isEmpty) {
      showSnack(context, 'No service items found.', error: true);
      return null;
    }
    return showDialog<Map<String, dynamic>>(
      context: context,
      builder: (context) => SimpleDialog(
        title: const Text('Select Service Item'),
        children: items
            .map(
              (item) => SimpleDialogOption(
                onPressed: () => Navigator.pop(context, item),
                child: Text(
                  '${item['productName'] ?? 'Product'} - ${item['serialNumber'] ?? '-'}',
                ),
              ),
            )
            .toList(),
      ),
    );
  }

  Future<Map<String, dynamic>?> _singleItemStatusDialog(
    Map<String, dynamic> request,
    Map<String, dynamic> item,
  ) async {
    final otp = TextEditingController();
    final notes = TextEditingController();
    final repairCost = TextEditingController();
    final newSerial = TextEditingController();
    final serviceCenter = TextEditingController();
    final tracking = TextEditingController();
    final courierName = TextEditingController();
    final courierCharge = TextEditingController();
    final serviceChargeReturn = TextEditingController();
    final paymentMode = TextEditingController(text: 'cash');
    final paymentAmount = TextEditingController();
    final paymentReference = TextEditingController();
    var status = '${item['status'] ?? request['status'] ?? 'in_house_repair'}';
    return showDialog<Map<String, dynamic>>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, setLocal) => AlertDialog(
          title: Text('Update ${item['serialNumber'] ?? 'Item'}'),
          content: SizedBox(
            width: 520,
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  DropdownButtonFormField<String>(
                    key: ValueKey(status),
                    initialValue: serviceStatuses.contains(status)
                        ? status
                        : 'in_house_repair',
                    decoration: const InputDecoration(labelText: 'Status'),
                    items: serviceStatuses
                        .where((s) => s != 'all')
                        .map(
                          (s) => DropdownMenuItem(
                            value: s,
                            child: Text(labelize(s)),
                          ),
                        )
                        .toList(),
                    onChanged: (v) => setLocal(() => status = v ?? status),
                  ),
                  const SizedBox(height: 10),
                  if (status == 'closed' ||
                      status == 'same_day_replacement' ||
                      status == 'rejected_for_service')
                    TextField(
                      controller: otp,
                      decoration: const InputDecoration(labelText: 'OTP'),
                    ),
                  if (status == 'gone_for_service' ||
                      status == 'in_house_repair') ...[
                    TextField(
                      controller: serviceCenter,
                      decoration: const InputDecoration(
                        labelText: 'Service Center / Vendor',
                      ),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: tracking,
                      decoration: const InputDecoration(
                        labelText: 'Docket / Tracking No.',
                      ),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: courierName,
                      decoration: const InputDecoration(
                        labelText: 'Courier Name',
                      ),
                    ),
                    if (status == 'gone_for_service') ...[
                      const SizedBox(height: 10),
                      TextField(
                        controller: courierCharge,
                        keyboardType: TextInputType.number,
                        decoration: const InputDecoration(
                          labelText: 'Outbound Courier Charge (Rs.)',
                        ),
                      ),
                    ],
                  ],
                  if (status == 'back_from_service') ...[
                    TextField(
                      controller: tracking,
                      decoration: const InputDecoration(
                        labelText: 'Return Docket No.',
                      ),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: courierName,
                      decoration: const InputDecoration(
                        labelText: 'Courier Name',
                      ),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: courierCharge,
                      keyboardType: TextInputType.number,
                      decoration: const InputDecoration(
                        labelText: 'Return Courier Charge (Rs.)',
                      ),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: serviceChargeReturn,
                      keyboardType: TextInputType.number,
                      decoration: const InputDecoration(
                        labelText: 'Service Charge from SC (Rs.)',
                      ),
                    ),
                  ],
                  if (status == 'closed' ||
                      status == 'same_day_replacement') ...[
                    const SizedBox(height: 10),
                    TextField(
                      controller: repairCost,
                      keyboardType: TextInputType.number,
                      decoration: const InputDecoration(
                        labelText: 'Payable / Parts Total (Rs.)',
                      ),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: newSerial,
                      decoration: const InputDecoration(
                        labelText: 'Replacement / New Serial',
                      ),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: paymentAmount,
                      keyboardType: TextInputType.number,
                      decoration: const InputDecoration(
                        labelText: 'Amount Collected Now (optional)',
                      ),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: paymentMode,
                      decoration: const InputDecoration(
                        labelText: 'Payment Mode (cash/upi/card/...)',
                      ),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: paymentReference,
                      decoration: const InputDecoration(
                        labelText: 'Payment Reference',
                      ),
                    ),
                  ],
                  const SizedBox(height: 10),
                  TextField(
                    controller: notes,
                    maxLines: 3,
                    decoration: const InputDecoration(labelText: 'Remarks'),
                  ),
                ],
              ),
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () {
                final details = <String, dynamic>{
                  'notes': notes.text.trim(),
                  'remarks': notes.text.trim(),
                };
                if (status == 'gone_for_service' ||
                    status == 'in_house_repair') {
                  details.addAll({
                    'serviceCenterName': serviceCenter.text.trim(),
                    'docketNumber': tracking.text.trim(),
                    'trackingNumber': tracking.text.trim(),
                    'courierName': courierName.text.trim(),
                    if (status == 'gone_for_service')
                      'outboundCourierCharge':
                          num.tryParse(courierCharge.text.trim()) ?? 0,
                  });
                }
                if (status == 'back_from_service') {
                  details.addAll({
                    'inboundDocketNumber': tracking.text.trim(),
                    'docketNumber': tracking.text.trim(),
                    'courierName': courierName.text.trim(),
                    'inboundCourierCharge':
                        num.tryParse(courierCharge.text.trim()) ?? 0,
                    'courierCharge':
                        num.tryParse(courierCharge.text.trim()) ?? 0,
                    'serviceChargeOnReturn':
                        num.tryParse(serviceChargeReturn.text.trim()) ?? 0,
                    'repairCost':
                        num.tryParse(serviceChargeReturn.text.trim()) ?? 0,
                  });
                }
                if (status == 'closed' || status == 'same_day_replacement') {
                  details.addAll({
                    'repairCost': num.tryParse(repairCost.text.trim()) ?? 0,
                    'totalAmount': num.tryParse(repairCost.text.trim()) ?? 0,
                    'customerPayableCharge':
                        num.tryParse(repairCost.text.trim()) ?? 0,
                    'newSerialNumber': newSerial.text.trim(),
                    if (paymentAmount.text.trim().isNotEmpty)
                      'amountCollectedNow':
                          num.tryParse(paymentAmount.text.trim()) ?? 0,
                    'paymentMode': paymentMode.text.trim().isEmpty
                        ? 'cash'
                        : paymentMode.text.trim(),
                    'paymentReference': paymentReference.text.trim(),
                  });
                }
                Navigator.pop(context, {
                  'status': status,
                  'otp': otp.text.trim(),
                  'details': details,
                });
              },
              child: const Text('Update'),
            ),
          ],
        ),
      ),
    );
  }

  List<String> _serialNumbers(Map<String, dynamic> request) {
    final out = <String>[];
    final products = request['servicedProducts'];
    if (products is List) {
      for (final product in products) {
        if (product is Map && product['items'] is List) {
          for (final item in product['items'] as List) {
            if (item is Map && '${item['serialNumber'] ?? ''}'.isNotEmpty)
              out.add('${item['serialNumber']}');
          }
        }
      }
    }
    return out;
  }

  Future<Map<String, dynamic>?> _statusUpdateDialog(
    List<String> serials,
  ) async {
    final otp = TextEditingController();
    final notes = TextEditingController();
    String status = 'in_house_repair';
    return showDialog<Map<String, dynamic>>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Batch Status Update'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            DropdownButtonFormField<String>(
              initialValue: status,
              decoration: const InputDecoration(labelText: 'Status'),
              items: serviceStatuses
                  .where((s) => s != 'all')
                  .map(
                    (s) => DropdownMenuItem(value: s, child: Text(labelize(s))),
                  )
                  .toList(),
              onChanged: (v) => status = v ?? status,
            ),
            const SizedBox(height: 10),
            TextField(
              controller: otp,
              decoration: const InputDecoration(labelText: 'OTP, if required'),
            ),
            const SizedBox(height: 10),
            TextField(
              controller: notes,
              decoration: const InputDecoration(labelText: 'Notes'),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, {
              'serialNumbers': serials,
              'status': status,
              'otp': otp.text.trim(),
              'details': {'notes': notes.text.trim()},
            }),
            child: const Text('Update'),
          ),
        ],
      ),
    );
  }

  Future<void> _createEmployee() async {
    final body = await _basicForm('Add Employee', [
      MasterField('name', 'Name', required: true),
      MasterField('email', 'Email', required: true),
      MasterField('phone', 'Phone', required: true),
      MasterField('password', 'Password', required: true, obscure: true),
    ]);
    if (body != null)
      await _send(
        'POST',
        '/api/firm-admin/employees',
        body: body,
        success: 'Employee created.',
      );
  }

  Future<void> _editEmployee(Map<String, dynamic> employee) async =>
      _editAccount('employees', employee);

  Future<void> _createEngineer() async {
    final body = await _basicForm('Enroll Engineer', [
      MasterField('name', 'Name', required: true),
      MasterField('phone', 'Phone', required: true),
      MasterField('email', 'Email'),
      MasterField('password', 'Password', required: true, obscure: true),
      MasterField('address', 'Address', required: true),
      MasterField('area', 'Area'),
      MasterField('pincode', 'Pincode'),
    ]);
    if (body != null)
      await _send(
        'POST',
        '/api/firm-admin/engineers',
        body: body,
        success: 'Engineer enrolled.',
      );
  }

  Future<void> _editEngineer(Map<String, dynamic> engineer) async {
    final body = await _basicForm('Edit Engineer', [
      MasterField('name', 'Name', required: true),
      MasterField('phone', 'Phone', required: true),
      MasterField('email', 'Email'),
      MasterField('password', 'New Password', obscure: true),
      MasterField('address', 'Address'),
      MasterField('area', 'Area'),
      MasterField('pincode', 'Pincode'),
    ], initial: engineer.map((k, v) => MapEntry(k, '$v')));
    if (body != null)
      await _send(
        'PUT',
        '/api/firm-admin/engineers/${recordId(engineer)}',
        body: body,
        success: 'Engineer updated.',
      );
  }

  Future<void> _toggleEngineer(Map<String, dynamic> engineer) async {
    final next = engineer['status'] == 'active' ? 'inactive' : 'active';
    await _send(
      'PATCH',
      '/api/firm-admin/engineers/${recordId(engineer)}/status',
      body: {'status': next},
      success: 'Engineer status updated.',
    );
  }

  Future<void> _deleteEngineer(Map<String, dynamic> engineer) async {
    final ok = await _confirm('Delete ${engineer['name']} permanently?');
    if (ok)
      await _send(
        'DELETE',
        '/api/firm-admin/engineers/${recordId(engineer)}',
        success: 'Engineer deleted.',
      );
  }

  Future<void> _editAccount(String kind, Map<String, dynamic> account) async {
    final body = await _basicForm('Edit ${labelize(kind)}', [
      MasterField('name', 'Name', required: true),
      MasterField('email', 'Email', required: true),
      MasterField('phone', 'Phone'),
      MasterField('password', 'New Password', obscure: true),
      MasterField('status', 'Status', options: const ['active', 'inactive']),
    ], initial: account.map((k, v) => MapEntry(k, '$v')));
    if (body == null) return;
    final id = recordId(account);
    await _send(
      'PUT',
      '/api/firm-admin/$kind/$id',
      body: {
        'name': body['name'],
        'email': body['email'],
        'phone': body['phone'],
      },
      success: 'Account updated.',
    );
    if ('${body['password'] ?? ''}'.isNotEmpty)
      await _send(
        'PUT',
        '/api/firm-admin/$kind/$id/password',
        body: {'password': body['password']},
        success: 'Password updated.',
      );
    await _send(
      'PUT',
      '/api/firm-admin/$kind/$id/status',
      body: {'status': body['status']},
      success: 'Status updated.',
    );
  }

  Future<void> _createContact() async {
    final body = await _basicForm('Add Contact', [
      MasterField('name', 'Name', required: true),
      MasterField('phone', 'Phone', required: true),
      MasterField('email', 'Email'),
      MasterField('type', 'Type', options: const ['customer', 'dealer']),
      MasterField('address', 'Address'),
    ]);
    if (body != null)
      await _send(
        'POST',
        '/api/firm-admin/contacts',
        body: body,
        success: 'Contact created.',
      );
  }

  Future<void> _editContact(Map<String, dynamic> contact) async {
    final body = await _basicForm(
      'Edit Contact',
      [
        MasterField('id', 'ID'),
        MasterField('name', 'Name', required: true),
        MasterField('phone', 'Phone', required: true),
        MasterField('email', 'Email'),
        MasterField('type', 'Type', options: const ['customer', 'dealer']),
        MasterField('address', 'Address'),
      ],
      initial: {
        ...contact.map((k, v) => MapEntry(k, '$v')),
        'id': recordId(contact),
      },
    );
    if (body != null)
      await _send(
        'PUT',
        '/api/firm-admin/contacts',
        body: body,
        success: 'Contact updated.',
      );
  }

  Future<void> _createProduct() async {
    final body = await _basicForm('Add Product', [
      MasterField('name', 'Product Name', required: true),
      MasterField('modelNo', 'Model No', required: true),
      MasterField('companyId', 'Company ID', required: true),
      MasterField('category', 'Category'),
      MasterField('warranty', 'Warranty Months', number: true),
      MasterField('serviceCharge', 'Service Charge', number: true),
    ]);
    if (body != null)
      await _send(
        'POST',
        '/api/firm-admin/products',
        body: body,
        success: 'Product created.',
      );
  }

  Future<void> _createProductWithCompany() async {
    final body = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (_) => _MasterFormDialog(
        title: 'Add Product with New Company',
        sections: const [
          MasterFormSection(
            title: 'Product',
            fields: [
              MasterField('productName', 'Product Name', required: true),
              MasterField('modelNo', 'Model No', required: true),
              MasterField('category', 'Category'),
              MasterField('warranty', 'Warranty Months', number: true),
              MasterField('serviceCharge', 'Service Charge', number: true),
            ],
          ),
          MasterFormSection(
            title: 'Company',
            fields: [
              MasterField('companyName', 'Company Name', required: true),
              MasterField('companyEmail', 'Company Email'),
              MasterField('companyPhone', 'Company Phone'),
              MasterField('companyAddress', 'Company Address'),
              MasterField('companyWebsite', 'Company Website'),
            ],
          ),
        ],
      ),
    );
    if (body == null) return;
    await _send(
      'POST',
      '/api/firm-admin/products-with-company',
      body: {
        'productData': {
          'name': body['productName'],
          'modelNo': body['modelNo'],
          'category': body['category'],
          'warranty': num.tryParse('${body['warranty'] ?? ''}') ?? 0,
          'serviceCharge':
              num.tryParse('${body['serviceCharge'] ?? ''}') ?? 0,
        },
        'companyData': {
          'name': body['companyName'],
          'email': body['companyEmail'],
          'phone': body['companyPhone'],
          'address': body['companyAddress'],
          'website': body['companyWebsite'],
        },
      },
      success: 'Product and company created.',
    );
  }

  Future<void> _editProduct(Map<String, dynamic> product) async {
    final body = await _basicForm('Edit Product', [
      MasterField('name', 'Product Name', required: true),
      MasterField('modelNo', 'Model No', required: true),
      MasterField('companyId', 'Company ID', required: true),
      MasterField('category', 'Category'),
      MasterField('warranty', 'Warranty Months', number: true),
      MasterField('serviceCharge', 'Service Charge', number: true),
    ], initial: product.map((k, v) => MapEntry(k, '$v')));
    if (body != null)
      await _send(
        'PUT',
        '/api/firm-admin/products/${recordId(product)}',
        body: body,
        success: 'Product updated.',
      );
  }

  Future<void> _createCompany() async {
    final body = await _basicForm('Add Company', [
      MasterField('name', 'Company Name', required: true),
      MasterField('email', 'Email'),
      MasterField('contact', 'Contact'),
      MasterField('phone', 'Phone'),
      MasterField('website', 'Website'),
      MasterField('address', 'Address'),
    ]);
    if (body != null)
      await _send(
        'POST',
        '/api/firm-admin/companies',
        body: body,
        success: 'Company created.',
      );
  }

  Future<void> _editCompany(Map<String, dynamic> company) async {
    final body = await _basicForm('Edit Company', [
      MasterField('name', 'Company Name', required: true),
      MasterField('email', 'Email'),
      MasterField('contact', 'Contact'),
      MasterField('phone', 'Phone'),
      MasterField('website', 'Website'),
      MasterField('address', 'Address'),
    ], initial: company.map((k, v) => MapEntry(k, '$v')));
    if (body != null)
      await _send(
        'PUT',
        '/api/firm-admin/companies/${recordId(company)}',
        body: body,
        success: 'Company updated.',
      );
  }

  Future<void> _createOnSiteRequest() async {
    final body = await _basicForm('New On-Site Request', [
      MasterField('customerName', 'Customer Name', required: true),
      MasterField('phone', 'Phone', required: true),
      MasterField('alternatePhone', 'Alternate Phone'),
      MasterField('address', 'Address', required: true),
      MasterField('pincode', 'Pincode'),
      MasterField('productName', 'Product Name'),
      MasterField('model', 'Model'),
      MasterField('serialNumber', 'Serial Number'),
      MasterField('problemDescription', 'Problem Description', required: true),
    ]);
    if (body != null) {
      await _send(
        'POST',
        '/api/on-site/requests',
        body: {
          'customerDetails': {
            'name': body['customerName'],
            'phone': body['phone'],
            'alternatePhone': body['alternatePhone'],
            'address': body['address'],
            'pincode': body['pincode'],
          },
          'productDetails': {
            'name': body['productName'],
            'model': body['model'],
            'serialNumber': body['serialNumber'],
          },
          'problemDescription': body['problemDescription'],
        },
        success: 'On-site request created.',
      );
    }
  }

  Future<void> _editOnSiteRequest(Map<String, dynamic> request) async {
    final body = await _basicForm(
      'Edit On-Site Request',
      [
        MasterField('customerName', 'Customer Name'),
        MasterField('phone', 'Phone'),
        MasterField('address', 'Address'),
        MasterField('pincode', 'Pincode'),
        MasterField('problemDescription', 'Problem Description'),
      ],
      initial: {
        'customerName': '${valueOf(request, 'customerDetails.name') ?? ''}',
        'phone': '${valueOf(request, 'customerDetails.phone') ?? ''}',
        'address': '${valueOf(request, 'customerDetails.address') ?? ''}',
        'pincode': '${valueOf(request, 'customerDetails.pincode') ?? ''}',
        'problemDescription': '${request['problemDescription'] ?? ''}',
      },
    );
    if (body != null)
      await _send(
        'PUT',
        '/api/on-site/requests/${recordId(request)}',
        body: body,
        success: 'On-site request updated.',
      );
  }

  Future<void> _assignEngineer(Map<String, dynamic> request) async {
    if (engineers.isEmpty) {
      showSnack(context, 'No engineers available.', error: true);
      return;
    }
    final result = await showDialog<String>(
      context: context,
      builder: (context) => SimpleDialog(
        title: const Text('Assign Engineer'),
        children: engineers
            .map(
              (e) => SimpleDialogOption(
                onPressed: () => Navigator.pop(context, recordId(e)),
                child: Text('${e['name']} - ${e['phone']}'),
              ),
            )
            .toList(),
      ),
    );
    if (result != null)
      await _send(
        'POST',
        '/api/on-site/requests/${recordId(request)}/assign',
        body: {'engineerId': result},
        success: 'Engineer assigned.',
      );
  }

  Future<void> _onSiteAction(
    String action,
    Map<String, dynamic> request,
  ) async {
    if (action == 'otp') {
      await _send(
        'POST',
        '/api/on-site/requests/${recordId(request)}/otp',
        body: {},
        success: 'OTP sent.',
      );
    } else if (action == 'status') {
      final body = await _basicForm('Update Job Status', [
        MasterField(
          'status',
          'Status',
          options: onSiteStatuses.where((s) => s != 'all').toList(),
        ),
        MasterField('notes', 'Notes'),
      ]);
      if (body != null)
        await _send(
          'PATCH',
          '/api/on-site/requests/${recordId(request)}/status',
          body: body,
          success: 'Status updated.',
        );
    } else if (action == 'close') {
      final body = await _basicForm('Close Job', [
        MasterField('otp', 'OTP'),
        MasterField('resolution', 'Resolution'),
        MasterField('charge', 'Charge', number: true),
      ]);
      if (body != null)
        await _send(
          'POST',
          '/api/on-site/requests/${recordId(request)}/close',
          body: body,
          success: 'Job closed.',
        );
    } else if (action == 'escalate') {
      final body = await _basicForm('Escalate Job', [
        MasterField('reason', 'Escalation Reason', required: true),
      ]);
      if (body != null)
        await _send(
          'POST',
          '/api/on-site/requests/${recordId(request)}/escalate',
          body: body,
          success: 'Job escalated.',
        );
    }
  }

  Future<Map<String, dynamic>?> _basicForm(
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

  Future<bool> _confirm(String message) async {
    return await showDialog<bool>(
          context: context,
          builder: (context) => AlertDialog(
            title: const Text('Confirm'),
            content: Text(message),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(context, false),
                child: const Text('Cancel'),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(context, true),
                child: const Text('Confirm'),
              ),
            ],
          ),
        ) ??
        false;
  }

  void _serviceDetailsDialog(Map<String, dynamic> request) {
    showDialog<void>(
      context: context,
      builder: (context) => ServiceRequestDetailsDialog(
        api: widget.api,
        request: request,
        onChanged: fetchAll,
        onOpenDocuments: () {
          Navigator.pop(context);
          _documentDialog(request);
        },
      ),
    );
  }

  void _onSiteDetailsDialog(Map<String, dynamic> request) {
    showDialog<void>(
      context: context,
      builder: (_) => OnSiteRequestDetailsDialog(request: request),
    );
  }

  void _dailyReportDialog() {
    showDialog<void>(
      context: context,
      builder: (_) => DailyReportDialog(api: widget.api),
    );
  }

  void _collectionsReportDialog() {
    showDialog<void>(
      context: context,
      builder: (_) => CollectionsReportDialog(api: widget.api),
    );
  }

  void _companyCommonDetailsDialog(Map<String, dynamic> company) {
    showDialog<void>(
      context: context,
      builder: (_) => CompanyCommonDetailsDialog(
        api: widget.api,
        company: company,
      ),
    );
  }

  void _documentDialog(Map<String, dynamic> request) {
    final slip = '${request['rmaSlipUrl'] ?? ''}'.trim();
    final challan = '${request['finalChallanUrl'] ?? ''}'.trim();
    showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Documents for ${request['rmaCode']}'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (slip.isNotEmpty)
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.picture_as_pdf),
                title: const Text('RMA Slip'),
                subtitle: Text(
                  slip,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                ),
                trailing: IconButton(
                  tooltip: 'Open',
                  onPressed: () => openExternalUrl(context, slip),
                  icon: const Icon(Icons.open_in_new),
                ),
              ),
            if (challan.isNotEmpty)
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: const Icon(Icons.receipt_long),
                title: const Text('Delivery Challan'),
                subtitle: Text(
                  challan,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                ),
                trailing: IconButton(
                  tooltip: 'Open',
                  onPressed: () => openExternalUrl(context, challan),
                  icon: const Icon(Icons.open_in_new),
                ),
              ),
            if (slip.isEmpty && challan.isEmpty)
              const Text('No documents available.'),
          ],
        ),
        actions: [
          if (slip.isNotEmpty)
            TextButton(
              onPressed: () => openExternalUrl(context, slip),
              child: const Text('Open RMA Slip'),
            ),
          if (challan.isNotEmpty)
            TextButton(
              onPressed: () => openExternalUrl(context, challan),
              child: const Text('Open Challan'),
            ),
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Close'),
          ),
        ],
      ),
    );
  }

  Future<void> _notificationsDialog() async {
    await showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Notifications'),
        content: SizedBox(
          width: 520,
          height: 420,
          child: notifications.isEmpty
              ? const Center(child: Text('No notifications.'))
              : ListView.separated(
                  itemCount: notifications.length,
                  separatorBuilder: (_, _) => const Divider(),
                  itemBuilder: (context, i) {
                    final n = notifications[i];
                    return ListTile(
                      title: Text('${n['message'] ?? ''}'),
                      subtitle: Text(formatDate(n['createdAt'])),
                      trailing: n['isRead'] == true
                          ? null
                          : TextButton(
                              onPressed: () => _send(
                                'PATCH',
                                '/api/firm-admin/notifications',
                                body: {'notificationId': recordId(n)},
                                success: 'Marked read.',
                              ),
                              child: const Text('Mark Read'),
                            ),
                    );
                  },
                ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Close'),
          ),
        ],
      ),
    );
  }

  void _exportServices() {
    final rows = filteredServices
        .map(
          (r) =>
              '${r['rmaCode']},${r['status']},${valueOf(r, 'requesterInfo.name')},${valueOf(r, 'requesterInfo.phone')}',
        )
        .join('\n');
    showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Export CSV'),
        content: SizedBox(
          width: 640,
          child: SelectableText('RMA Code,Status,Requester,Phone\n$rows'),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Close'),
          ),
        ],
      ),
    );
  }

  Future<void> _profileDialog(BuildContext context) async {
    final name = TextEditingController(text: widget.session.name);
    final email = TextEditingController(text: widget.session.email ?? '');
    final phone = TextEditingController(text: widget.session.phone ?? '');
    final firmName = TextEditingController(
      text: firm?['name']?.toString() ?? widget.session.firmName ?? '',
    );
    await showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Profile Settings'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: name,
                decoration: const InputDecoration(labelText: 'Name'),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: email,
                decoration: const InputDecoration(labelText: 'Email'),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: phone,
                decoration: const InputDecoration(labelText: 'Phone'),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: firmName,
                decoration: const InputDecoration(labelText: 'Firm Name'),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () async {
              await _send(
                'PUT',
                '/api/profile/update',
                body: {
                  'name': name.text,
                  'email': email.text,
                  'phone': phone.text,
                  'firmName': firmName.text,
                },
                success: 'Profile updated.',
              );
              if (context.mounted) Navigator.pop(context);
            },
            child: const Text('Save'),
          ),
        ],
      ),
    );
  }
}
