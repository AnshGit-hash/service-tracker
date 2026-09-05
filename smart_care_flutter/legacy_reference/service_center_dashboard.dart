part of '../main.dart';

class ServiceCenterDashboardScreen extends StatefulWidget {
  const ServiceCenterDashboardScreen({
    super.key,
    required this.api,
    required this.session,
    required this.onLogout,
  });

  final ApiClient api;
  final UserSession session;
  final Future<void> Function() onLogout;

  @override
  State<ServiceCenterDashboardScreen> createState() =>
      _ServiceCenterDashboardScreenState();
}

class _ServiceCenterDashboardScreenState
    extends State<ServiceCenterDashboardScreen>
    with SingleTickerProviderStateMixin {
  late final TabController tabs;
  bool loading = false;
  final serial = TextEditingController();
  Map<String, dynamic>? found;
  List<Map<String, dynamic>> accepted = [];

  @override
  void initState() {
    super.initState();
    tabs = TabController(length: 2, vsync: this);
    fetchAccepted();
  }

  @override
  void dispose() {
    tabs.dispose();
    super.dispose();
  }

  Future<void> fetchAccepted() async {
    setState(() => loading = true);
    try {
      final result = await widget.api.request(
        'GET',
        '/api/service-center/requests',
      );
      accepted = normalizeItems(result.data);
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Future<void> searchSerial() async {
    if (serial.text.trim().isEmpty) {
      showSnack(context, 'Please enter a serial number.', error: true);
      return;
    }
    setState(() {
      loading = true;
      found = null;
    });
    try {
      final result = await widget.api.request(
        'GET',
        '/api/service-center/find-by-serial?serialNumber=${Uri.encodeComponent(serial.text.trim())}',
      );
      found = result.data is Map<String, dynamic>
          ? Map<String, dynamic>.from(result.data as Map<String, dynamic>)
          : null;
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Future<void> acceptFound() async {
    if (found == null || found!['item'] is! Map) return;
    final item = found!['item'] as Map;
    await _send(
      'PUT',
      '/api/service-center/requests/${recordId(found!)}/items/${Uri.encodeComponent('${item['serialNumber']}')}/accept',
      {},
      'Product accepted.',
    );
    setState(() {
      found = null;
      serial.clear();
      tabs.index = 1;
    });
    await fetchAccepted();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        backgroundColor: bg,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Service Center Dashboard',
              style: TextStyle(fontWeight: FontWeight.w900),
            ),
            Text(
              'Welcome, ${widget.session.name}',
              style: const TextStyle(fontSize: 12, color: Colors.white60),
            ),
          ],
        ),
        actions: [
          IconButton(onPressed: fetchAccepted, icon: const Icon(Icons.refresh)),
          IconButton(
            onPressed: _profileDialog,
            icon: const Icon(Icons.settings),
          ),
          IconButton(
            onPressed: widget.onLogout,
            icon: const Icon(Icons.logout),
          ),
        ],
        bottom: TabBar(
          controller: tabs,
          indicatorColor: red,
          tabs: const [
            Tab(text: 'Accept Product'),
            Tab(text: 'Accepted Products'),
          ],
        ),
      ),
      body: TabBarView(
        controller: tabs,
        children: [_acceptTab(), _acceptedTab()],
      ),
    );
  }

  Widget _acceptTab() {
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 680),
            child: Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const Text(
                      'Find and Accept a Product',
                      style: TextStyle(
                        fontSize: 22,
                        fontWeight: FontWeight.w900,
                      ),
                    ),
                    const SizedBox(height: 8),
                    const Text(
                      'Enter the product serial number to find the service request.',
                      style: TextStyle(color: Colors.white60),
                    ),
                    const SizedBox(height: 16),
                    Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: serial,
                            decoration: const InputDecoration(
                              labelText: 'Serial Number',
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        FilledButton(
                          onPressed: loading ? null : searchSerial,
                          child: loading
                              ? const CircularProgressIndicator()
                              : const Icon(Icons.search),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
        if (found != null) _foundCard(found!),
      ],
    );
  }

  Widget _foundCard(Map<String, dynamic> req) {
    final item = req['item'] is Map ? req['item'] as Map : <String, dynamic>{};
    final acceptedBy = '${item['acceptedByServiceCenterId'] ?? ''}'.isNotEmpty;
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 680),
        child: Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Service Request Found: ${req['rmaCode'] ?? '-'}',
                  style: const TextStyle(
                    fontSize: 20,
                    fontWeight: FontWeight.w800,
                  ),
                ),
                const SizedBox(height: 12),
                KeyValueGrid(
                  item: {
                    'Product': _productNames(req),
                    'Serial Number': item['serialNumber'],
                    'Problem': item['problemDescription'],
                  },
                ),
                const SizedBox(height: 14),
                acceptedBy
                    ? const StatusChip('Already Accepted')
                    : FilledButton.icon(
                        onPressed: loading ? null : acceptFound,
                        icon: const Icon(Icons.check_circle),
                        label: const Text('Accept This Product'),
                      ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _acceptedTab() {
    return RefreshIndicator(
      onRefresh: fetchAccepted,
      child: loading && accepted.isEmpty
          ? const Center(child: CircularProgressIndicator())
          : ListView(
              padding: const EdgeInsets.all(16),
              children: [
                const Text(
                  'Accepted Products',
                  style: TextStyle(fontSize: 24, fontWeight: FontWeight.w900),
                ),
                const SizedBox(height: 12),
                if (accepted.isEmpty)
                  const EmptyPanel()
                else
                  ..._acceptedRows(),
              ],
            ),
    );
  }

  List<Widget> _acceptedRows() {
    final cards = <Widget>[];
    for (final req in accepted) {
      final products = req['servicedProducts'];
      if (products is List) {
        for (final product in products) {
          if (product is Map && product['items'] is List) {
            for (final item in product['items'] as List) {
              if (item is Map) {
                cards.add(
                  _acceptedCard(
                    req,
                    Map<String, dynamic>.from(product),
                    Map<String, dynamic>.from(item),
                  ),
                );
              }
            }
          }
        }
      }
    }
    return cards;
  }

  Widget _acceptedCard(
    Map<String, dynamic> req,
    Map<String, dynamic> product,
    Map<String, dynamic> item,
  ) {
    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                const CircleAvatar(
                  backgroundColor: Color(0x22DC2626),
                  child: Icon(Icons.build, color: Colors.redAccent),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '${req['rmaCode'] ?? '-'}',
                        style: const TextStyle(
                          fontSize: 17,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                      Text(
                        '${product['productName'] ?? '-'} - ${product['model'] ?? product['modelNo'] ?? '-'}',
                        style: const TextStyle(color: Colors.white60),
                      ),
                    ],
                  ),
                ),
                StatusChip(_lastServiceCenterStatus(req)),
              ],
            ),
            const SizedBox(height: 12),
            KeyValueGrid(
              item: {
                'Serial Number': item['serialNumber'],
                'Problem': item['problemDescription'],
              },
            ),
            const Divider(height: 22),
            OutlinedButton.icon(
              onPressed: () => _updateItemStatus(req, item),
              icon: const Icon(Icons.build),
              label: const Text('Update Status'),
            ),
          ],
        ),
      ),
    );
  }

  String _lastServiceCenterStatus(Map<String, dynamic> req) {
    final updates = req['serviceCenterStatusUpdates'];
    if (updates is List && updates.isNotEmpty && updates.last is Map) {
      return '${updates.last['status'] ?? 'Accepted'}';
    }
    return 'Accepted';
  }

  String _productNames(Map<String, dynamic> req) {
    final products = req['servicedProducts'];
    if (products is List) {
      return products
          .whereType<Map>()
          .map((p) => '${p['productName'] ?? '-'}')
          .join(', ');
    }
    return '-';
  }

  Future<void> _updateItemStatus(
    Map<String, dynamic> req,
    Map<String, dynamic> item,
  ) async {
    final details = TextEditingController();
    String status = 'in_repair';
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Update ${item['serialNumber']}'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            DropdownButtonFormField<String>(
              initialValue: status,
              decoration: const InputDecoration(labelText: 'Status'),
              items: const [
                DropdownMenuItem(value: 'accepted', child: Text('Accepted')),
                DropdownMenuItem(value: 'in_repair', child: Text('In Repair')),
                DropdownMenuItem(value: 'repaired', child: Text('Repaired')),
                DropdownMenuItem(
                  value: 'unrepairable',
                  child: Text('Unrepairable'),
                ),
                DropdownMenuItem(
                  value: 'ready_to_dispatch',
                  child: Text('Ready To Dispatch'),
                ),
              ],
              onChanged: (value) => status = value ?? status,
            ),
            const SizedBox(height: 10),
            TextField(
              controller: details,
              decoration: const InputDecoration(labelText: 'Details'),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Update'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    await _send(
      'PATCH',
      '/api/service-center/requests/${recordId(req)}/items/${Uri.encodeComponent('${item['serialNumber']}')}/status',
      {'status': status, 'details': details.text.trim()},
      'Status updated.',
    );
    await fetchAccepted();
  }

  Future<void> _send(
    String method,
    String path,
    Object body,
    String success,
  ) async {
    try {
      await widget.api.request(method, path, body: body);
      if (mounted) showSnack(context, success);
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    }
  }

  Future<void> _profileDialog() async {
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
              await _send('PUT', '/api/profile/update', {
                'name': name.text,
                'email': email.text,
                'phone': phone.text,
              }, 'Profile updated.');
              if (context.mounted) Navigator.pop(context);
            },
            child: const Text('Save'),
          ),
        ],
      ),
    );
  }
}
