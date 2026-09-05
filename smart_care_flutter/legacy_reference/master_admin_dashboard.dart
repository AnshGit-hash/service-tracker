part of '../main.dart';

class MasterAdminDashboardScreen extends StatefulWidget {
  const MasterAdminDashboardScreen({
    super.key,
    required this.api,
    required this.session,
    required this.onLogout,
  });

  final ApiClient api;
  final UserSession session;
  final Future<void> Function() onLogout;

  @override
  State<MasterAdminDashboardScreen> createState() =>
      _MasterAdminDashboardScreenState();
}

class _MasterAdminDashboardScreenState extends State<MasterAdminDashboardScreen>
    with SingleTickerProviderStateMixin {
  late final TabController tabs;
  bool loading = true;
  List<Map<String, dynamic>> inquiries = [];
  List<Map<String, dynamic>> firms = [];
  List<Map<String, dynamic>> serviceCenters = [];
  List<Map<String, dynamic>> admins = [];
  List<Map<String, dynamic>> customers = [];

  @override
  void initState() {
    super.initState();
    tabs = TabController(length: 5, vsync: this);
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
        widget.api.request('GET', '/api/master-admin/inquiries'),
        widget.api.request('GET', '/api/master-admin/firms'),
        widget.api.request('GET', '/api/master-admin/service-centers'),
        widget.api.request('GET', '/api/master-admin/admins'),
        widget.api.request('GET', '/api/master-admin/customers'),
      ]);
      inquiries = normalizeItems(results[0].data);
      firms = normalizeItems(results[1].data);
      serviceCenters = normalizeItems(results[2].data);
      admins = normalizeItems(results[3].data);
      customers = normalizeItems(results[4].data);
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Future<void> _send(
    String method,
    String path, {
    Map<String, dynamic>? body,
    String success = 'Updated successfully.',
  }) async {
    try {
      await widget.api.request(method, path, body: body);
      if (mounted) showSnack(context, success);
      await fetchAll();
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final pendingCount = inquiries
        .where((inq) => inq['status'] == 'pending')
        .length;
    return Scaffold(
      appBar: AppBar(
        backgroundColor: bg,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Master Admin Dashboard',
              style: TextStyle(fontWeight: FontWeight.w900),
            ),
            Text(
              'System Overview - Welcome, ${widget.session.name}',
              style: const TextStyle(fontSize: 12, color: Colors.white60),
            ),
          ],
        ),
        actions: [
          IconButton(
            tooltip: 'Refresh Data',
            onPressed: loading ? null : fetchAll,
            icon: loading
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.refresh),
          ),
          IconButton(
            tooltip: 'Reset Any User Password',
            onPressed: _resetPasswordDialog,
            icon: const Icon(Icons.lock_reset),
          ),
          IconButton(
            tooltip: 'Settings',
            onPressed: () => _profileDialog(context),
            icon: const Icon(Icons.settings),
          ),
          IconButton(
            tooltip: 'Logout',
            onPressed: widget.onLogout,
            icon: const Icon(Icons.logout),
          ),
        ],
        bottom: TabBar(
          controller: tabs,
          isScrollable: true,
          indicatorColor: red,
          tabs: const [
            Tab(text: 'Inquiries'),
            Tab(text: 'Firms'),
            Tab(text: 'Service Centers'),
            Tab(text: 'Firm Admins'),
            Tab(text: 'Customers'),
          ],
        ),
      ),
      body: RefreshIndicator(
        onRefresh: fetchAll,
        child: Column(
          children: [
            SizedBox(
              height: 92,
              child: ListView(
                padding: const EdgeInsets.all(12),
                scrollDirection: Axis.horizontal,
                children: [
                  StatTile(
                    label: 'Total Firms',
                    value: '${firms.length}',
                    color: Colors.redAccent,
                  ),
                  StatTile(
                    label: 'Service Centers',
                    value: '${serviceCenters.length}',
                    color: Colors.orangeAccent,
                  ),
                  StatTile(
                    label: 'Total Admins',
                    value: '${admins.length}',
                    color: Colors.blueAccent,
                  ),
                  StatTile(
                    label: 'Total Customers',
                    value: '${customers.length}',
                    color: Colors.greenAccent,
                  ),
                  StatTile(
                    label: 'Pending Inquiries',
                    value: '$pendingCount',
                    color: Colors.amberAccent,
                  ),
                ],
              ),
            ),
            Expanded(
              child: TabBarView(
                controller: tabs,
                children: [
                  _inquiriesTab(),
                  _firmsTab(),
                  _serviceCentersTab(),
                  _adminsTab(),
                  _customersTab(),
                ],
              ),
            ),
          ],
        ),
      ),
      floatingActionButton: AnimatedBuilder(
        animation: tabs,
        builder: (context, _) {
          if (tabs.index == 1) {
            return FloatingActionButton.extended(
              backgroundColor: red,
              onPressed: () => _createOrganizationDialog(role: 'firmAdmin'),
              icon: const Icon(Icons.add_business),
              label: const Text('Add Firm'),
            );
          }
          if (tabs.index == 2) {
            return FloatingActionButton.extended(
              backgroundColor: red,
              onPressed: () =>
                  _createOrganizationDialog(role: 'service-center'),
              icon: const Icon(Icons.add),
              label: const Text('Add Service Center'),
            );
          }
          if (tabs.index == 3) {
            return FloatingActionButton.extended(
              backgroundColor: red,
              onPressed: () => _createOrganizationDialog(role: 'firmAdmin'),
              icon: const Icon(Icons.person_add),
              label: const Text('Add Firm Admin'),
            );
          }
          return const SizedBox.shrink();
        },
      ),
    );
  }

  Widget _inquiriesTab() {
    if (loading && inquiries.isEmpty) {
      return const Center(child: CircularProgressIndicator());
    }
    if (inquiries.isEmpty) return const EmptyPanel();
    return ListView.separated(
      padding: const EdgeInsets.all(16),
      itemCount: inquiries.length,
      separatorBuilder: (_, _) => const SizedBox(height: 10),
      itemBuilder: (context, i) {
        final inq = inquiries[i];
        final id = '${inq['_id'] ?? inq['id'] ?? ''}';
        final isRegistration = inq['type'] == 'registration_request';
        final status = '${inq['status'] ?? 'pending'}';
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
                      child: Icon(
                        isRegistration ? Icons.person_add : Icons.message,
                        color: Colors.redAccent,
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            '${inq['name'] ?? inq['adminName'] ?? 'Inquiry'}',
                            style: const TextStyle(
                              fontSize: 17,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                          Text(
                            '${inq['phone'] ?? inq['adminPhone'] ?? ''} • ${formatDate(inq['createdAt'])}',
                            style: const TextStyle(color: Colors.white60),
                          ),
                        ],
                      ),
                    ),
                    StatusChip(status),
                  ],
                ),
                const SizedBox(height: 12),
                Text(
                  isRegistration
                      ? 'Firm: ${inq['firmName'] ?? '-'}\nAddress: ${inq['address'] ?? '-'}\nRole: ${inq['role'] ?? '-'}'
                      : '${inq['message'] ?? '-'}',
                  style: const TextStyle(color: Colors.white70),
                ),
                const Divider(height: 22),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    if (status != 'resolved' && isRegistration)
                      FilledButton.icon(
                        style: FilledButton.styleFrom(
                          backgroundColor: Colors.green.shade700,
                        ),
                        onPressed: () => _approveRegistrationDialog(inq),
                        icon: const Icon(Icons.verified),
                        label: const Text('Approve & Create'),
                      ),
                    if (status != 'resolved')
                      OutlinedButton.icon(
                        onPressed: () => _send(
                          'PATCH',
                          '/api/master-admin/inquiries',
                          body: {'id': id, 'status': 'contacted'},
                          success: 'Inquiry marked contacted.',
                        ),
                        icon: const Icon(Icons.mark_chat_read),
                        label: const Text('Contacted'),
                      ),
                    if (status != 'resolved')
                      OutlinedButton.icon(
                        onPressed: () => _send(
                          'PATCH',
                          '/api/master-admin/inquiries',
                          body: {'id': id, 'status': 'resolved'},
                          success: 'Inquiry marked resolved.',
                        ),
                        icon: const Icon(Icons.check_circle),
                        label: const Text('Resolved'),
                      ),
                  ],
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _firmsTab() {
    return _organizationCards(
      records: firms,
      serviceCenter: false,
      emptyText: 'No firms found.',
    );
  }

  Widget _serviceCentersTab() {
    return _organizationCards(
      records: serviceCenters,
      serviceCenter: true,
      emptyText: 'No service centers found.',
    );
  }

  Widget _organizationCards({
    required List<Map<String, dynamic>> records,
    required bool serviceCenter,
    required String emptyText,
  }) {
    if (loading && records.isEmpty) {
      return const Center(child: CircularProgressIndicator());
    }
    if (records.isEmpty) {
      return Center(
        child: Text(emptyText, style: const TextStyle(color: Colors.white60)),
      );
    }
    return ListView.separated(
      padding: const EdgeInsets.all(16),
      itemCount: records.length,
      separatorBuilder: (_, _) => const SizedBox(height: 10),
      itemBuilder: (context, i) {
        final org = records[i];
        final id = recordId(org);
        final status = serviceCenter
            ? '${org['status'] ?? '-'}'
            : '${org['subscriptionStatus'] ?? org['status'] ?? '-'}';
        return Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    CircleAvatar(
                      backgroundColor: red.withValues(alpha: .15),
                      child: Icon(
                        serviceCenter ? Icons.handyman : Icons.business,
                        color: Colors.redAccent,
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            '${org['name'] ?? 'Organization'}',
                            style: const TextStyle(
                              fontSize: 18,
                              fontWeight: FontWeight.w900,
                            ),
                          ),
                          Text(
                            '${org['email'] ?? '-'}',
                            style: const TextStyle(color: Colors.white60),
                          ),
                        ],
                      ),
                    ),
                    StatusChip(status),
                  ],
                ),
                const SizedBox(height: 12),
                KeyValueGrid(
                  item: {
                    'adminName': org['adminName'],
                    'phone': org['phone'],
                    'address': org['address'],
                    'subscriptionTier': org['subscriptionTier'],
                    'subscriptionExpiryDate': formatDate(
                      org['subscriptionExpiryDate'],
                    ),
                    'employeeCount': org['employeeCount'],
                  },
                ),
                const Divider(height: 22),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    OutlinedButton.icon(
                      onPressed: () => _subscriptionDialog(org),
                      icon: const Icon(Icons.calendar_month),
                      label: const Text('Subscription'),
                    ),
                    if (!serviceCenter)
                      OutlinedButton.icon(
                        onPressed: () => _editFirmDialog(org),
                        icon: const Icon(Icons.edit),
                        label: const Text('Edit'),
                      ),
                    OutlinedButton.icon(
                      onPressed: () => _transactionHistoryDialog(org),
                      icon: const Icon(Icons.history),
                      label: const Text('History'),
                    ),
                    OutlinedButton.icon(
                      onPressed: () => _send(
                        'POST',
                        '/api/master-admin/notifications',
                        body: {
                          'firmId': id,
                          'message':
                              'Payment Reminder: Your subscription for ${org['name']} is expiring or has expired. Please clear your dues to avoid service interruption.',
                          'type': 'payment_reminder',
                        },
                        success: 'Payment reminder sent.',
                      ),
                      icon: const Icon(Icons.notifications_active),
                      label: const Text('Remind'),
                    ),
                  ],
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _adminsTab() {
    return _userCards(
      users: admins,
      title: 'Firm Admin',
      icon: Icons.admin_panel_settings,
      onEdit: (admin) => _editUserDialog(admin, kind: 'admins'),
    );
  }

  Widget _customersTab() {
    return _userCards(
      users: customers,
      title: 'Customer',
      icon: Icons.people,
      onEdit: (customer) => _editUserDialog(customer, kind: 'customers'),
    );
  }

  Widget _userCards({
    required List<Map<String, dynamic>> users,
    required String title,
    required IconData icon,
    required void Function(Map<String, dynamic>) onEdit,
  }) {
    if (loading && users.isEmpty) {
      return const Center(child: CircularProgressIndicator());
    }
    if (users.isEmpty) return const EmptyPanel();
    return ListView.separated(
      padding: const EdgeInsets.all(16),
      itemCount: users.length,
      separatorBuilder: (_, _) => const SizedBox(height: 10),
      itemBuilder: (context, i) {
        final user = users[i];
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
                            '${user['name'] ?? title}',
                            style: const TextStyle(
                              fontSize: 17,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                          Text(
                            '${user['email'] ?? '-'}',
                            style: const TextStyle(color: Colors.white60),
                          ),
                        ],
                      ),
                    ),
                    StatusChip('${user['status'] ?? '-'}'),
                  ],
                ),
                const SizedBox(height: 12),
                KeyValueGrid(
                  item: {
                    'phone': user['phone'],
                    'role': user['role'],
                    'firmName': user['firmName'],
                    'createdAt': formatDate(user['createdAt']),
                  },
                ),
                const Divider(height: 22),
                OutlinedButton.icon(
                  onPressed: () => onEdit(user),
                  icon: const Icon(Icons.manage_accounts),
                  label: Text('Edit $title'),
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Future<void> _createOrganizationDialog({required String role}) async {
    final isServiceCenter = role == 'service-center';
    final result = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (context) => _MasterFormDialog(
        title: isServiceCenter ? 'Create Service Center' : 'Create Firm',
        sections: [
          MasterFormSection(
            title: isServiceCenter ? 'Service Center Details' : 'Firm Details',
            fields: [
              MasterField(
                'firmName',
                isServiceCenter ? 'Service Center Name' : 'Firm Name',
                required: true,
              ),
              MasterField('firmEmail', 'Email', required: true),
              MasterField('firmPhone', 'Phone', required: true),
              MasterField('address', 'Address'),
              MasterField('website', 'Website'),
            ],
          ),
          MasterFormSection(
            title: 'Admin Account Details',
            fields: [
              MasterField('adminName', 'Admin Name', required: true),
              MasterField('adminEmail', 'Admin Email', required: true),
              MasterField('adminPhone', 'Admin Phone', required: true),
              MasterField(
                'password',
                'Password',
                required: true,
                obscure: true,
              ),
            ],
          ),
        ],
      ),
    );
    if (result == null) return;
    result['role'] = role;
    await _send(
      'POST',
      '/api/auth/register',
      body: result,
      success: isServiceCenter ? 'Service center created.' : 'Firm created.',
    );
  }

  Future<void> _editFirmDialog(Map<String, dynamic> firm) async {
    final result = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (context) => _MasterFormDialog(
        title: 'Edit Firm',
        initialValues: {
          'name': '${firm['name'] ?? ''}',
          'email': '${firm['email'] ?? ''}',
          'phone': '${firm['phone'] ?? ''}',
          'address': '${firm['address'] ?? ''}',
          'website': '${firm['website'] ?? ''}',
        },
        sections: [
          MasterFormSection(
            title: 'Firm Details',
            fields: [
              MasterField('name', 'Firm Name', required: true),
              MasterField('email', 'Email', required: true),
              MasterField('phone', 'Phone'),
              MasterField('address', 'Address'),
              MasterField('website', 'Website'),
            ],
          ),
        ],
      ),
    );
    if (result == null) return;
    await _send(
      'PUT',
      '/api/master-admin/firms/${recordId(firm)}',
      body: result,
      success: 'Firm updated.',
    );
  }

  Future<void> _editUserDialog(
    Map<String, dynamic> user, {
    required String kind,
  }) async {
    final status = '${user['status'] ?? 'active'}';
    final result = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (context) => _MasterFormDialog(
        title: kind == 'admins' ? 'Edit Firm Admin' : 'Edit Customer',
        initialValues: {
          'name': '${user['name'] ?? ''}',
          'email': '${user['email'] ?? ''}',
          'phone': '${user['phone'] ?? ''}',
          'password': '',
          'status': status,
        },
        sections: [
          MasterFormSection(
            title: 'Account Details',
            fields: [
              MasterField('name', 'Full Name', required: true),
              MasterField(
                'email',
                kind == 'customers' ? 'Username' : 'Email',
                required: true,
              ),
              MasterField('phone', 'Phone'),
              MasterField('password', 'New Password', obscure: true),
              MasterField(
                'status',
                'Status',
                options: const ['active', 'inactive'],
              ),
            ],
          ),
        ],
      ),
    );
    if (result == null) return;
    final id = recordId(user);
    await _send(
      'PUT',
      '/api/master-admin/$kind/$id',
      body: {
        'name': result['name'],
        'email': result['email'],
        'phone': result['phone'],
      },
      success: 'User details updated.',
    );
    if ('${result['password'] ?? ''}'.isNotEmpty) {
      await _send(
        'PUT',
        '/api/master-admin/$kind/$id/password',
        body: {'password': result['password']},
        success: 'Password updated.',
      );
    }
    await _send(
      'PUT',
      '/api/master-admin/$kind/$id/status',
      body: {'status': result['status']},
      success: 'Status updated.',
    );
  }

  Future<void> _approveRegistrationDialog(Map<String, dynamic> inquiry) async {
    final result = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (context) => _ApproveRegistrationDialog(inquiry: inquiry),
    );
    if (result == null) return;
    await _send(
      'POST',
      '/api/master-admin/approve-registration',
      body: result,
      success: 'Registration approved and account created.',
    );
  }

  Future<void> _subscriptionDialog(Map<String, dynamic> firm) async {
    await showDialog<void>(
      context: context,
      builder: (context) =>
          _SubscriptionDialog(api: widget.api, firm: firm, onUpdated: fetchAll),
    );
  }

  Future<void> _transactionHistoryDialog(Map<String, dynamic> firm) async {
    await showDialog<void>(
      context: context,
      builder: (context) =>
          _TransactionHistoryDialog(api: widget.api, firm: firm),
    );
  }

  Future<void> _profileDialog(BuildContext context) async {
    final name = TextEditingController(text: widget.session.name);
    final email = TextEditingController(text: widget.session.email ?? '');
    final phone = TextEditingController(text: widget.session.phone ?? '');
    await showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Profile Settings'),
        content: Column(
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
          ],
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

  Future<void> _resetPasswordDialog() async {
    await showDialog<void>(
      context: context,
      builder: (_) => _ResetUserPasswordDialog(api: widget.api),
    );
  }
}

class MasterField {
  const MasterField(
    this.key,
    this.label, {
    this.required = false,
    this.obscure = false,
    this.number = false,
    this.options,
  });
  final String key;
  final String label;
  final bool required;
  final bool obscure;
  final bool number;
  final List<String>? options;
}

class MasterFormSection {
  const MasterFormSection({required this.title, required this.fields});
  final String title;
  final List<MasterField> fields;
}

class _MasterFormDialog extends StatefulWidget {
  const _MasterFormDialog({
    required this.title,
    required this.sections,
    this.initialValues = const {},
  });

  final String title;
  final List<MasterFormSection> sections;
  final Map<String, String> initialValues;

  @override
  State<_MasterFormDialog> createState() => _MasterFormDialogState();
}

class _MasterFormDialogState extends State<_MasterFormDialog> {
  late final Map<String, TextEditingController> controllers;
  late final Map<String, String> optionValues;

  @override
  void initState() {
    super.initState();
    controllers = {};
    optionValues = {};
    for (final section in widget.sections) {
      for (final field in section.fields) {
        final value = widget.initialValues[field.key] ?? '';
        if (field.options == null) {
          controllers[field.key] = TextEditingController(text: value);
        } else {
          optionValues[field.key] = value.isEmpty
              ? field.options!.first
              : value;
        }
      }
    }
  }

  void _submit() {
    final body = <String, dynamic>{};
    for (final section in widget.sections) {
      for (final field in section.fields) {
        final value = field.options == null
            ? controllers[field.key]!.text.trim()
            : optionValues[field.key];
        if (field.required && (value == null || value.isEmpty)) {
          showSnack(context, '${field.label} is required.', error: true);
          return;
        }
        body[field.key] = field.number ? num.tryParse(value ?? '') ?? 0 : value;
      }
    }
    Navigator.pop(context, body);
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(widget.title),
      content: SizedBox(
        width: 620,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (final section in widget.sections) ...[
                Text(
                  section.title,
                  style: const TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                const SizedBox(height: 10),
                for (final field in section.fields) ...[
                  if (field.options == null)
                    TextField(
                      controller: controllers[field.key],
                      obscureText: field.obscure,
                      keyboardType: field.number
                          ? TextInputType.number
                          : TextInputType.text,
                      decoration: InputDecoration(
                        labelText:
                            '${field.label}${field.required ? ' *' : ''}',
                      ),
                    )
                  else
                    DropdownButtonFormField<String>(
                      initialValue: optionValues[field.key],
                      decoration: InputDecoration(labelText: field.label),
                      items: field.options!
                          .map(
                            (option) => DropdownMenuItem(
                              value: option,
                              child: Text(labelize(option)),
                            ),
                          )
                          .toList(),
                      onChanged: (value) => setState(
                        () => optionValues[field.key] =
                            value ?? field.options!.first,
                      ),
                    ),
                  const SizedBox(height: 10),
                ],
                const Divider(height: 24),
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
}

class _ApproveRegistrationDialog extends StatefulWidget {
  const _ApproveRegistrationDialog({required this.inquiry});
  final Map<String, dynamic> inquiry;

  @override
  State<_ApproveRegistrationDialog> createState() =>
      _ApproveRegistrationDialogState();
}

class _ApproveRegistrationDialogState
    extends State<_ApproveRegistrationDialog> {
  final controllers = <String, TextEditingController>{};
  String role = 'firmAdmin';
  String hasPayment = 'no';
  String paymentMode = 'cash';

  @override
  void initState() {
    super.initState();
    final inq = widget.inquiry;
    role = '${inq['role'] ?? 'firmAdmin'}';
    for (final entry in {
      'firmName': '${inq['firmName'] ?? ''}',
      'firmEmail': '${inq['email'] ?? ''}',
      'firmPhone': '${inq['phone'] ?? ''}',
      'address': '${inq['address'] ?? ''}',
      'website': '${inq['website'] ?? ''}',
      'adminName': '${inq['adminName'] ?? inq['name'] ?? ''}',
      'adminEmail': '${inq['adminEmail'] ?? inq['email'] ?? ''}',
      'adminPhone': '${inq['adminPhone'] ?? inq['phone'] ?? ''}',
      'password': '',
      'subscriptionValidity': '1',
      'amount': '',
      'referenceId': '',
    }.entries) {
      controllers[entry.key] = TextEditingController(text: entry.value);
    }
  }

  void _submit() {
    if (controllers['password']!.text.trim().isEmpty) {
      showSnack(context, 'Password is required.', error: true);
      return;
    }
    final body = <String, dynamic>{
      'inquiryId': '${widget.inquiry['_id'] ?? widget.inquiry['id']}',
      'role': role,
      'firmName': controllers['firmName']!.text.trim(),
      'firmEmail': controllers['firmEmail']!.text.trim(),
      'firmPhone': controllers['firmPhone']!.text.trim(),
      'address': controllers['address']!.text.trim(),
      'website': controllers['website']!.text.trim(),
      'adminName': controllers['adminName']!.text.trim(),
      'adminEmail': controllers['adminEmail']!.text.trim(),
      'adminPhone': controllers['adminPhone']!.text.trim(),
      'password': controllers['password']!.text.trim(),
      'subscriptionValidity': controllers['subscriptionValidity']!.text.trim(),
    };
    if (hasPayment == 'yes') {
      body['initialPayment'] = {
        'amount': controllers['amount']!.text.trim(),
        'mode': paymentMode,
        'referenceId': controllers['referenceId']!.text.trim(),
      };
    }
    Navigator.pop(context, body);
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Approve Registration Request'),
      content: SizedBox(
        width: 680,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text(
                'Organization Details',
                style: TextStyle(fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 10),
              _field('firmName', 'Firm/Center Name *'),
              _field('firmEmail', 'Official Email *'),
              _field('firmPhone', 'Phone *'),
              _field('address', 'Address'),
              _field('website', 'Website'),
              const Divider(height: 24),
              const Text(
                'Administrator Details',
                style: TextStyle(fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 10),
              _field('adminName', 'Admin Name *'),
              _field('adminEmail', 'Admin Email *'),
              _field('adminPhone', 'Admin Phone *'),
              _field('password', 'Assign Password *', obscure: true),
              DropdownButtonFormField<String>(
                initialValue: role,
                decoration: const InputDecoration(labelText: 'Role'),
                items: const [
                  DropdownMenuItem(
                    value: 'firmAdmin',
                    child: Text('Firm Admin'),
                  ),
                  DropdownMenuItem(
                    value: 'service-center',
                    child: Text('Service Center'),
                  ),
                ],
                onChanged: (value) =>
                    setState(() => role = value ?? 'firmAdmin'),
              ),
              const Divider(height: 24),
              const Text(
                'Initial Payment & Subscription',
                style: TextStyle(fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 10),
              _field(
                'subscriptionValidity',
                'Subscription Validity (Months)',
                number: true,
              ),
              DropdownButtonFormField<String>(
                initialValue: hasPayment,
                decoration: const InputDecoration(
                  labelText: 'Record Initial Payment?',
                ),
                items: const [
                  DropdownMenuItem(value: 'no', child: Text('No')),
                  DropdownMenuItem(value: 'yes', child: Text('Yes')),
                ],
                onChanged: (value) =>
                    setState(() => hasPayment = value ?? 'no'),
              ),
              if (hasPayment == 'yes') ...[
                const SizedBox(height: 10),
                _field('amount', 'Amount Paid', number: true),
                DropdownButtonFormField<String>(
                  initialValue: paymentMode,
                  decoration: const InputDecoration(labelText: 'Payment Mode'),
                  items: const [
                    DropdownMenuItem(value: 'cash', child: Text('Cash')),
                    DropdownMenuItem(value: 'upi', child: Text('UPI / Online')),
                    DropdownMenuItem(
                      value: 'bank_transfer',
                      child: Text('Bank Transfer'),
                    ),
                    DropdownMenuItem(value: 'cheque', child: Text('Cheque')),
                  ],
                  onChanged: (value) =>
                      setState(() => paymentMode = value ?? 'cash'),
                ),
                const SizedBox(height: 10),
                _field('referenceId', 'Reference / Transaction ID'),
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
        FilledButton(onPressed: _submit, child: const Text('Approve & Create')),
      ],
    );
  }

  Widget _field(
    String key,
    String label, {
    bool obscure = false,
    bool number = false,
  }) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: TextField(
        controller: controllers[key],
        obscureText: obscure,
        keyboardType: number ? TextInputType.number : TextInputType.text,
        decoration: InputDecoration(labelText: label),
      ),
    );
  }
}

class _SubscriptionDialog extends StatefulWidget {
  const _SubscriptionDialog({
    required this.api,
    required this.firm,
    required this.onUpdated,
  });
  final ApiClient api;
  final Map<String, dynamic> firm;
  final Future<void> Function() onUpdated;

  @override
  State<_SubscriptionDialog> createState() => _SubscriptionDialogState();
}

class _SubscriptionDialogState extends State<_SubscriptionDialog>
    with SingleTickerProviderStateMixin {
  late final TabController tabs;
  late String tier;
  late final TextEditingController expiry;
  late final TextEditingController amount;
  late final TextEditingController bankTxnId;
  String paymentMode = 'cash';
  String durationMonths = '12';
  bool enableWhatsApp = false;
  bool loading = false;
  bool loadingTally = true;
  List<String> collections = [];
  Set<String> selectedCollections = {};

  @override
  void initState() {
    super.initState();
    tabs = TabController(length: 2, vsync: this);
    tier = '${widget.firm['subscriptionTier'] ?? 'basic'}';
    expiry = TextEditingController(
      text: dateInput(widget.firm['subscriptionExpiryDate']),
    );
    amount = TextEditingController();
    bankTxnId = TextEditingController();
    enableWhatsApp = widget.firm['enableWhatsApp'] == true;
    final existing = widget.firm['accessibleTallyCollections'];
    if (existing is List) {
      selectedCollections = existing.map((e) => '$e').toSet();
    }
    _loadTallyCollections();
  }

  Future<void> _loadTallyCollections() async {
    try {
      final result = await widget.api.request(
        'GET',
        '/api/master-admin/tally-collections',
      );
      final data = result.data;
      if (data is List) {
        collections = data.map((e) => '$e').toList()..sort();
      }
    } catch (_) {
      collections = [];
    } finally {
      if (mounted) setState(() => loadingTally = false);
    }
  }

  Future<void> _saveSettings() async {
    setState(() => loading = true);
    try {
      await widget.api.request(
        'PUT',
        '/api/master-admin/firms/${recordId(widget.firm)}/subscription',
        body: {
          'subscriptionTier': tier,
          'subscriptionExpiryDate': expiry.text.isEmpty
              ? null
              : DateTime.parse(expiry.text).toUtc().toIso8601String(),
          'enableWhatsApp': enableWhatsApp,
          'accessibleTallyCollections': selectedCollections.toList(),
        },
      );
      await widget.onUpdated();
      if (mounted) {
        showSnack(context, 'Subscription settings updated.');
        Navigator.pop(context);
      }
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Future<void> _recordPayment() async {
    setState(() => loading = true);
    try {
      final result = await widget.api.request(
        'POST',
        '/api/master-admin/transactions',
        body: {
          'firmId': recordId(widget.firm),
          'amount': amount.text.trim(),
          'paymentMode': paymentMode,
          'bankTransactionId': bankTxnId.text.trim(),
          'durationMonths': durationMonths,
        },
      );
      await widget.onUpdated();
      if (mounted) {
        final receipt = result.data is Map ? result.data['receiptUrl'] : null;
        showSnack(
          context,
          receipt == null
              ? 'Payment recorded.'
              : 'Payment recorded. Receipt: $receipt',
        );
        Navigator.pop(context);
      }
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(
        'Manage Firm\n${widget.firm['name'] ?? ''}',
        style: const TextStyle(fontSize: 20),
      ),
      content: SizedBox(
        width: 520,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TabBar(
              controller: tabs,
              tabs: const [
                Tab(text: 'Settings'),
                Tab(text: 'Record Payment'),
              ],
            ),
            SizedBox(
              height: 430,
              child: TabBarView(
                controller: tabs,
                children: [_settingsTab(), _paymentTab()],
              ),
            ),
          ],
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

  Widget _settingsTab() {
    return ListView(
      padding: const EdgeInsets.only(top: 14),
      children: [
        DropdownButtonFormField<String>(
          initialValue: tier,
          decoration: const InputDecoration(labelText: 'Subscription Tier'),
          items: const [
            DropdownMenuItem(value: 'basic', child: Text('Basic')),
            DropdownMenuItem(value: 'advanced', child: Text('Advanced')),
          ],
          onChanged: (value) => setState(() => tier = value ?? 'basic'),
        ),
        const SizedBox(height: 10),
        TextField(
          controller: expiry,
          decoration: const InputDecoration(
            labelText: 'Expiry Date',
            hintText: 'YYYY-MM-DD',
          ),
        ),
        const SizedBox(height: 10),
        SwitchListTile(
          title: const Text('Enable WhatsApp'),
          value: enableWhatsApp,
          onChanged: (value) => setState(() => enableWhatsApp = value),
        ),
        const SizedBox(height: 8),
        const Text(
          'Tally Access',
          style: TextStyle(fontWeight: FontWeight.w800),
        ),
        if (loadingTally) const LinearProgressIndicator(),
        for (final name in collections)
          CheckboxListTile(
            value: selectedCollections.contains(name),
            title: Text(name),
            onChanged: (value) => setState(() {
              if (value == true) {
                selectedCollections.add(name);
              } else {
                selectedCollections.remove(name);
              }
            }),
          ),
        const SizedBox(height: 12),
        FilledButton(
          onPressed: loading ? null : _saveSettings,
          child: const Text('Save Settings'),
        ),
      ],
    );
  }

  Widget _paymentTab() {
    return ListView(
      padding: const EdgeInsets.only(top: 14),
      children: [
        TextField(
          controller: amount,
          keyboardType: TextInputType.number,
          decoration: const InputDecoration(labelText: 'Amount (INR)'),
        ),
        const SizedBox(height: 10),
        DropdownButtonFormField<String>(
          initialValue: durationMonths,
          decoration: const InputDecoration(labelText: 'Duration'),
          items: const [
            DropdownMenuItem(value: '1', child: Text('1 Month')),
            DropdownMenuItem(value: '6', child: Text('6 Months')),
            DropdownMenuItem(value: '12', child: Text('1 Year')),
            DropdownMenuItem(value: '24', child: Text('2 Years')),
          ],
          onChanged: (value) => setState(() => durationMonths = value ?? '12'),
        ),
        const SizedBox(height: 10),
        DropdownButtonFormField<String>(
          initialValue: paymentMode,
          decoration: const InputDecoration(labelText: 'Payment Mode'),
          items: const [
            DropdownMenuItem(value: 'cash', child: Text('Cash')),
            DropdownMenuItem(value: 'online', child: Text('Online')),
            DropdownMenuItem(
              value: 'bank_transfer',
              child: Text('Bank Transfer'),
            ),
          ],
          onChanged: (value) => setState(() => paymentMode = value ?? 'cash'),
        ),
        if (paymentMode != 'cash') ...[
          const SizedBox(height: 10),
          TextField(
            controller: bankTxnId,
            decoration: const InputDecoration(labelText: 'Bank Transaction ID'),
          ),
        ],
        const SizedBox(height: 16),
        FilledButton(
          style: FilledButton.styleFrom(backgroundColor: Colors.green.shade700),
          onPressed: loading ? null : _recordPayment,
          child: const Text('Record Payment & Generate Receipt'),
        ),
      ],
    );
  }
}

class _TransactionHistoryDialog extends StatefulWidget {
  const _TransactionHistoryDialog({required this.api, required this.firm});
  final ApiClient api;
  final Map<String, dynamic> firm;

  @override
  State<_TransactionHistoryDialog> createState() =>
      _TransactionHistoryDialogState();
}

class _TransactionHistoryDialogState extends State<_TransactionHistoryDialog> {
  bool loading = true;
  List<Map<String, dynamic>> transactions = [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final result = await widget.api.request(
        'GET',
        '/api/master-admin/transactions?firmId=${recordId(widget.firm)}',
      );
      transactions = normalizeItems(result.data);
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(
        'Transaction History\n${widget.firm['name'] ?? ''}',
        style: const TextStyle(fontSize: 20),
      ),
      content: SizedBox(
        width: 760,
        height: 460,
        child: loading
            ? const Center(child: CircularProgressIndicator())
            : transactions.isEmpty
            ? const Center(child: Text('No transactions found.'))
            : ListView.separated(
                itemCount: transactions.length,
                separatorBuilder: (_, _) => const SizedBox(height: 8),
                itemBuilder: (context, i) {
                  final txn = transactions[i];
                  return ListTile(
                    tileColor: panelSoft,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(8),
                    ),
                    title: Text(
                      '${txn['systemTransactionId'] ?? txn['_id'] ?? 'Transaction'}',
                    ),
                    subtitle: Text(
                      '${formatDate(txn['createdAt'])} • ${txn['paymentMode'] ?? '-'} • ${txn['durationMonths'] ?? '-'} months',
                    ),
                    trailing: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.end,
                      children: [
                        Text(
                          '₹${txn['amount'] ?? '-'}',
                          style: const TextStyle(
                            color: Colors.greenAccent,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        if (txn['receiptUrl'] != null)
                          InkWell(
                            onTap: () => openExternalUrl(
                              context,
                              '${txn['receiptUrl']}',
                            ),
                            child: const Text(
                              'Open receipt',
                              style: TextStyle(
                                fontSize: 11,
                                color: Colors.blueAccent,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ),
                      ],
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
    );
  }
}

class _ResetUserPasswordDialog extends StatefulWidget {
  const _ResetUserPasswordDialog({required this.api});

  final ApiClient api;

  @override
  State<_ResetUserPasswordDialog> createState() =>
      _ResetUserPasswordDialogState();
}

class _ResetUserPasswordDialogState extends State<_ResetUserPasswordDialog> {
  final query = TextEditingController();
  final password = TextEditingController();
  final confirmPassword = TextEditingController();
  List<Map<String, dynamic>> results = [];
  Map<String, dynamic>? selected;
  bool searching = false;
  bool saving = false;

  @override
  void dispose() {
    query.dispose();
    password.dispose();
    confirmPassword.dispose();
    super.dispose();
  }

  Future<void> _search() async {
    final q = query.text.trim();
    if (q.isEmpty) return;
    setState(() {
      searching = true;
      selected = null;
    });
    try {
      final result = await widget.api.request(
        'GET',
        '/api/master-admin/users?q=${Uri.encodeComponent(q)}',
      );
      results = normalizeItems(result.data);
      if (mounted && results.isEmpty) {
        showSnack(context, 'No users found.');
      }
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => searching = false);
    }
  }

  Future<void> _reset() async {
    if (selected == null) return;
    if (password.text.trim().length < 6) {
      showSnack(context, 'Password must be at least 6 characters.', error: true);
      return;
    }
    if (password.text != confirmPassword.text) {
      showSnack(context, 'Passwords do not match.', error: true);
      return;
    }
    setState(() => saving = true);
    try {
      final id = recordId(selected!);
      await widget.api.request(
        'PUT',
        '/api/master-admin/users/$id/password',
        body: {'password': password.text.trim()},
      );
      if (mounted) {
        showSnack(
          context,
          '${selected!['name'] ?? 'User'}\'s password updated.',
        );
        setState(() {
          selected = null;
          password.clear();
          confirmPassword.clear();
        });
      }
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Reset Any User Password'),
      content: SizedBox(
        width: 520,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text(
                'Search by name, email, phone, or role.',
                style: TextStyle(color: Colors.white60),
              ),
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: query,
                      decoration: const InputDecoration(
                        labelText: 'Search users',
                        prefixIcon: Icon(Icons.search),
                      ),
                      onSubmitted: (_) => _search(),
                    ),
                  ),
                  const SizedBox(width: 8),
                  FilledButton(
                    onPressed: searching ? null : _search,
                    child: searching
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.search),
                  ),
                ],
              ),
              if (results.isNotEmpty) ...[
                const SizedBox(height: 12),
                ConstrainedBox(
                  constraints: const BoxConstraints(maxHeight: 220),
                  child: ListView.separated(
                    shrinkWrap: true,
                    itemCount: results.length,
                    separatorBuilder: (_, _) => const SizedBox(height: 6),
                    itemBuilder: (context, i) {
                      final user = results[i];
                      final selectedId = selected == null
                          ? null
                          : recordId(selected!);
                      final isSelected = selectedId == recordId(user);
                      return ListTile(
                        selected: isSelected,
                        selectedTileColor: red.withValues(alpha: .2),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(8),
                          side: BorderSide(
                            color: isSelected ? red : border,
                          ),
                        ),
                        title: Text('${user['name'] ?? 'User'}'),
                        subtitle: Text(
                          [
                            '${user['email'] ?? ''}',
                            '${user['phone'] ?? ''}',
                            '${user['role'] ?? ''}',
                            if ('${user['firmName'] ?? ''}'.isNotEmpty)
                              '${user['firmName']}',
                          ].where((part) => part.trim().isNotEmpty).join(' · '),
                        ),
                        onTap: () => setState(() => selected = user),
                      );
                    },
                  ),
                ),
              ],
              if (selected != null) ...[
                const SizedBox(height: 16),
                Text(
                  'New password for ${selected!['name'] ?? 'user'}',
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: password,
                  obscureText: true,
                  decoration: const InputDecoration(labelText: 'New Password'),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: confirmPassword,
                  obscureText: true,
                  decoration: const InputDecoration(
                    labelText: 'Confirm Password',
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
        if (selected != null)
          FilledButton(
            onPressed: saving ? null : _reset,
            child: Text(saving ? 'Updating...' : 'Update Password'),
          ),
      ],
    );
  }
}
