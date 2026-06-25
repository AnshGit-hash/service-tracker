part of '../main.dart';

class EngineerDashboardScreen extends StatefulWidget {
  const EngineerDashboardScreen({
    super.key,
    required this.api,
    required this.session,
    required this.onLogout,
  });

  final ApiClient api;
  final UserSession session;
  final Future<void> Function() onLogout;

  @override
  State<EngineerDashboardScreen> createState() =>
      _EngineerDashboardScreenState();
}

class _EngineerDashboardScreenState extends State<EngineerDashboardScreen> {
  bool loading = true;
  String search = '';
  List<Map<String, dynamic>> requests = [];

  @override
  void initState() {
    super.initState();
    fetchRequests();
  }

  Future<void> fetchRequests() async {
    setState(() => loading = true);
    try {
      final result = await widget.api.request('GET', '/api/on-site/requests');
      requests = normalizeItems(result.data);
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
    final active = requests.where((r) => r['status'] != 'closed').length;
    final working = requests
        .where((r) => r['status'] == 'work_in_progress')
        .length;
    final hold = requests.where((r) => r['status'] == 'on_hold').length;
    return Scaffold(
      backgroundColor: const Color(0xFF030712),
      appBar: AppBar(
        backgroundColor: const Color(0xFF030712),
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'My Visits',
              style: TextStyle(fontWeight: FontWeight.w900),
            ),
            Text(
              'Field Service Console - ${widget.session.name}',
              style: const TextStyle(fontSize: 12, color: Colors.white60),
            ),
          ],
        ),
        actions: [
          IconButton(
            onPressed: loading ? null : fetchRequests,
            icon: loading
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.refresh),
          ),
          IconButton(
            onPressed: widget.onLogout,
            icon: const Icon(Icons.logout, color: Colors.redAccent),
          ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: fetchRequests,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            SizedBox(
              height: 78,
              child: ListView(
                scrollDirection: Axis.horizontal,
                children: [
                  StatTile(
                    label: 'Active',
                    value: '$active',
                    color: Colors.blueAccent,
                  ),
                  StatTile(
                    label: 'Working',
                    value: '$working',
                    color: Colors.purpleAccent,
                  ),
                  StatTile(
                    label: 'On Hold',
                    value: '$hold',
                    color: Colors.orangeAccent,
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),
            TextField(
              decoration: const InputDecoration(
                prefixIcon: Icon(Icons.search),
                labelText:
                    'Search by ticket, customer, phone, address, product, or issue',
              ),
              onChanged: (value) => setState(() => search = value),
            ),
            const SizedBox(height: 14),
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
              ...filtered.map(_taskCard),
          ],
        ),
      ),
    );
  }

  Widget _taskCard(Map<String, dynamic> req) {
    final status = '${req['status'] ?? ''}';
    final closed = status == 'closed' || req['escalatedToRma'] != null;
    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                const CircleAvatar(
                  backgroundColor: Color(0x223B82F6),
                  child: Icon(
                    Icons.home_repair_service,
                    color: Colors.blueAccent,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '${valueOf(req, 'customerDetails.name') ?? 'Customer'}',
                        style: const TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                      Text(
                        '${req['ticketId'] ?? '-'}',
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
                'Scheduled': formatDate(
                  valueOf(req, 'assignmentDetails.expectedVisitAt'),
                ),
                'Address':
                    '${valueOf(req, 'customerDetails.address') ?? '-'} ${valueOf(req, 'customerDetails.pincode') ?? ''}',
                'Phone': valueOf(req, 'customerDetails.phone'),
                'Alternate': valueOf(req, 'customerDetails.alternatePhone'),
                'Product': valueOf(req, 'productDetails.name'),
                'Model': valueOf(req, 'productDetails.model'),
                'Serial': valueOf(req, 'productDetails.serialNumber'),
                'Issue':
                    valueOf(req, 'productDetails.problemDescription') ??
                    req['problemDescription'],
                'Escalation': req['escalatedToRma'],
              },
            ),
            if (!closed) ...[
              const Divider(height: 22),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: _engineerActions(req, status),
              ),
            ],
          ],
        ),
      ),
    );
  }

  List<Widget> _engineerActions(Map<String, dynamic> req, String status) {
    if (status == 'assigned') {
      return [
        FilledButton.icon(
          onPressed: () => _updateStatus(req, 'engineer_en_route'),
          icon: const Icon(Icons.play_arrow),
          label: const Text('Start Travel'),
        ),
      ];
    }
    if (status == 'engineer_en_route') {
      return [
        FilledButton.icon(
          onPressed: () => _updateStatus(req, 'work_in_progress'),
          icon: const Icon(Icons.build),
          label: const Text('Start Work'),
        ),
      ];
    }
    if (status == 'work_in_progress') {
      return [
        OutlinedButton.icon(
          onPressed: () => _updateStatus(req, 'on_hold'),
          icon: const Icon(Icons.pause),
          label: const Text('Hold'),
        ),
        FilledButton.icon(
          onPressed: () => _closeJob(req),
          icon: const Icon(Icons.check_circle),
          label: const Text('Finish'),
        ),
      ];
    }
    if (status == 'on_hold') {
      return [
        FilledButton.icon(
          onPressed: () => _updateStatus(req, 'work_in_progress'),
          icon: const Icon(Icons.play_arrow),
          label: const Text('Resume Work'),
        ),
      ];
    }
    return [
      OutlinedButton.icon(
        onPressed: () => _updateStatus(req, 'work_in_progress'),
        icon: const Icon(Icons.update),
        label: const Text('Update Status'),
      ),
      FilledButton.icon(
        onPressed: () => _closeJob(req),
        icon: const Icon(Icons.check_circle),
        label: const Text('Finish'),
      ),
    ];
  }

  Future<void> _updateStatus(Map<String, dynamic> req, String status) async {
    final notes = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Update to ${labelize(status)}'),
        content: TextField(
          controller: notes,
          decoration: const InputDecoration(labelText: 'Notes'),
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
    await _send('PATCH', '/api/on-site/requests/${recordId(req)}/status', {
      'status': status,
      'notes': notes.text.trim(),
    }, 'Status updated.');
  }

  Future<void> _closeJob(Map<String, dynamic> req) async {
    final otp = TextEditingController();
    final resolution = TextEditingController();
    final charge = TextEditingController(text: '0');
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Complete Service Job'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              OutlinedButton.icon(
                onPressed: () => _send(
                  'POST',
                  '/api/on-site/requests/${recordId(req)}/otp',
                  {},
                  'OTP sent.',
                  refresh: false,
                ),
                icon: const Icon(Icons.password),
                label: const Text('Send OTP'),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: otp,
                decoration: const InputDecoration(labelText: 'OTP'),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: resolution,
                decoration: const InputDecoration(labelText: 'Resolution'),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: charge,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(labelText: 'Charge'),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Close Job'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    await _send('POST', '/api/on-site/requests/${recordId(req)}/close', {
      'otp': otp.text.trim(),
      'resolution': resolution.text.trim(),
      'charge': num.tryParse(charge.text.trim()) ?? 0,
    }, 'Job closed.');
  }

  Future<void> _send(
    String method,
    String path,
    Object body,
    String success, {
    bool refresh = true,
  }) async {
    try {
      await widget.api.request(method, path, body: body);
      if (mounted) showSnack(context, success);
      if (refresh) await fetchRequests();
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    }
  }
}
