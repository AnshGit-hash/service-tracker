part of '../main.dart';

class CustomerDashboardScreen extends StatefulWidget {
  const CustomerDashboardScreen({
    super.key,
    required this.api,
    required this.session,
    required this.onLogout,
  });

  final ApiClient api;
  final UserSession session;
  final Future<void> Function() onLogout;

  @override
  State<CustomerDashboardScreen> createState() =>
      _CustomerDashboardScreenState();
}

class _CustomerDashboardScreenState extends State<CustomerDashboardScreen> {
  bool loading = true;
  String search = '';
  List<Map<String, dynamic>> requests = [];
  List<Map<String, dynamic>> preRequests = [];

  @override
  void initState() {
    super.initState();
    fetchData();
  }

  Future<void> fetchData() async {
    if (widget.session.phone == null || widget.session.phone!.isEmpty) return;
    setState(() => loading = true);
    try {
      final results = await Future.wait([
        widget.api.request(
          'GET',
          '/api/public/service-requests?phone=${Uri.encodeComponent(widget.session.phone!)}',
        ),
        widget.api.request('GET', '/api/customer/pre-service-requests'),
      ]);
      requests = normalizeItems(results[0].data);
      preRequests = normalizeItems(results[1].data);
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  List<Map<String, dynamic>> get filtered {
    final query = search.toLowerCase().trim();
    if (query.isEmpty) return requests;
    return requests
        .where((req) => jsonEncode(req).toLowerCase().contains(query))
        .toList();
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
              'My Service Dashboard',
              style: TextStyle(fontWeight: FontWeight.w900),
            ),
            Text(
              'Welcome, ${widget.session.name}',
              style: const TextStyle(fontSize: 12, color: Colors.white60),
            ),
          ],
        ),
        actions: [
          IconButton(onPressed: fetchData, icon: const Icon(Icons.refresh)),
          IconButton(
            onPressed: _profileDialog,
            icon: const Icon(Icons.settings),
          ),
          IconButton(
            onPressed: widget.onLogout,
            icon: const Icon(Icons.logout),
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        backgroundColor: red,
        onPressed: _createPreRma,
        icon: const Icon(Icons.add),
        label: const Text('Start New Request'),
      ),
      body: RefreshIndicator(
        onRefresh: fetchData,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            if (preRequests.isNotEmpty) ...[
              const Row(
                children: [
                  Icon(Icons.qr_code, color: Colors.amber),
                  SizedBox(width: 8),
                  Text(
                    'Pending Check-Ins (Pre-RMA)',
                    style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              ...preRequests.map(_preRmaCard),
              const SizedBox(height: 20),
            ],
            Row(
              children: [
                const Expanded(
                  child: Text(
                    'Active Service Requests',
                    style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800),
                  ),
                ),
                SizedBox(
                  width: 240,
                  child: TextField(
                    decoration: const InputDecoration(
                      prefixIcon: Icon(Icons.search),
                      labelText: 'Search RMA',
                    ),
                    onChanged: (v) => setState(() => search = v),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            if (loading)
              const Center(
                child: Padding(
                  padding: EdgeInsets.all(32),
                  child: CircularProgressIndicator(),
                ),
              )
            else if (filtered.isEmpty)
              const EmptyPanel()
            else
              ...filtered.map(_serviceCard),
          ],
        ),
      ),
    );
  }

  Widget _preRmaCard(Map<String, dynamic> pre) {
    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    '${pre['preRmaCode'] ?? pre['code'] ?? '-'}',
                    style: const TextStyle(
                      fontSize: 24,
                      fontWeight: FontWeight.w900,
                      color: Colors.amber,
                    ),
                  ),
                ),
                const StatusChip('Expires In 5 Days'),
              ],
            ),
            const SizedBox(height: 8),
            KeyValueGrid(
              item: {
                'To': pre['firmName'],
                'Items':
                    '${pre['productCount'] ?? '-'} (${pre['firstProduct'] ?? '-'})',
                'Created': formatDate(pre['createdAt']),
              },
            ),
          ],
        ),
      ),
    );
  }

  Widget _serviceCard(Map<String, dynamic> req) {
    final products = req['servicedProducts'];
    final productCount = products is List ? products.length : 0;
    final firstProduct =
        products is List && products.isNotEmpty && products.first is Map
        ? products.first['productName']
        : '-';
    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const CircleAvatar(
                  backgroundColor: Color(0x22DC2626),
                  child: Icon(Icons.receipt_long, color: Colors.redAccent),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'RMA: ${req['rmaCode'] ?? '-'}',
                        style: const TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                      Text(
                        'Product: $firstProduct${productCount > 1 ? ' (+${productCount - 1} more)' : ''}',
                        style: const TextStyle(color: Colors.white60),
                      ),
                      Text(
                        'Service Center: ${valueOf(req, 'firmInfo.name') ?? '-'}',
                        style: const TextStyle(
                          color: Colors.white38,
                          fontSize: 12,
                        ),
                      ),
                    ],
                  ),
                ),
                Text(
                  formatDate(req['createdAt']),
                  style: const TextStyle(color: Colors.white54, fontSize: 12),
                ),
              ],
            ),
            const SizedBox(height: 14),
            ServiceTimeline(status: '${req['status'] ?? ''}'),
          ],
        ),
      ),
    );
  }

  Future<void> _createPreRma() async {
    final body = await showDialog<Map<String, dynamic>>(
      context: context,
      builder: (_) => ProductRequestDialog(
        api: widget.api,
        module: preRmaModule,
        session: widget.session,
      ),
    );
    if (body == null) return;
    try {
      await widget.api.request(
        'POST',
        '/api/customer/pre-service-requests',
        body: body,
      );
      if (mounted) showSnack(context, 'Pre-RMA created.');
      await fetchData();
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
            onPressed: () {
              final body = {
                'name': name.text,
                'email': email.text,
                'phone': phone.text,
              };
              Navigator.pop(context);
              _updateProfile(body);
            },
            child: const Text('Save'),
          ),
        ],
      ),
    );
  }

  Future<void> _updateProfile(Map<String, String> body) async {
    try {
      await widget.api.request('PUT', '/api/profile/update', body: body);
      if (mounted) showSnack(context, 'Profile updated.');
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    }
  }
}
