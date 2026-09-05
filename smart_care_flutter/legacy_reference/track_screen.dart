part of '../main.dart';

class TrackScreen extends StatefulWidget {
  const TrackScreen({super.key, required this.api});
  final ApiClient api;

  @override
  State<TrackScreen> createState() => _TrackScreenState();
}

class _TrackScreenState extends State<TrackScreen> {
  final rma = TextEditingController();
  bool loading = false;
  Map<String, dynamic>? result;
  String? error;

  Future<void> _search() async {
    if (rma.text.trim().isEmpty) return;
    setState(() {
      loading = true;
      error = null;
      result = null;
    });
    try {
      final res = await widget.api.request(
        'GET',
        '/api/public/service-requests/${Uri.encodeComponent(rma.text.trim())}',
      );
      setState(() => result = res.data as Map<String, dynamic>);
    } catch (e) {
      setState(() => error = e.toString());
    } finally {
      setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final status = result == null ? null : '${result!['status'] ?? ''}';
    return Scaffold(
      appBar: AppBar(title: const Text('Track Your Service Request')),
      body: Shell(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 720),
          child: ListView(
            children: [
              const Text(
                'Track Your Service Request',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 30, fontWeight: FontWeight.w900),
              ),
              const SizedBox(height: 8),
              const Text(
                'Enter your RMA code below to see the current status of your item.',
                textAlign: TextAlign.center,
                style: TextStyle(color: Colors.white60),
              ),
              const SizedBox(height: 24),
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: rma,
                      decoration: const InputDecoration(
                        hintText: 'e.g., 2025-ABC123',
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  FilledButton(
                    onPressed: loading ? null : _search,
                    style: FilledButton.styleFrom(
                      backgroundColor: red,
                      minimumSize: const Size(56, 56),
                    ),
                    child: loading
                        ? const CircularProgressIndicator()
                        : const Icon(Icons.search),
                  ),
                ],
              ),
              const SizedBox(height: 24),
              if (error != null) ErrorPanel(message: error!, onRetry: _search),
              if (result != null)
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'RMA: ${result!['rmaCode']}',
                          style: const TextStyle(
                            fontSize: 20,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                        const SizedBox(height: 6),
                        Text(
                          'Service Center: ${valueOf(result!, 'firmInfo.name') ?? '-'}',
                          style: const TextStyle(color: Colors.white60),
                        ),
                        const SizedBox(height: 18),
                        ServiceTimeline(status: status),
                      ],
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class ServiceTimeline extends StatelessWidget {
  const ServiceTimeline({super.key, required this.status});
  final String? status;

  @override
  Widget build(BuildContext context) {
    const steps = [
      'in_for_service',
      'gone_for_service',
      'in_house_repair',
      'back_from_service',
      'closed',
    ];
    const labels = [
      'Request Received',
      'Sent to Service Center',
      'Under Repair',
      'Ready for Collection',
      'Delivered',
    ];
    if (status == 'rejected_for_service' || status == 'same_day_replacement') {
      return StatusChip(
        status == 'rejected_for_service'
            ? 'Request Rejected'
            : 'Replacement Issued',
      );
    }
    final current = steps.indexOf(status ?? '');
    return Column(
      children: [
        for (var i = 0; i < steps.length; i++)
          ListTile(
            leading: CircleAvatar(
              backgroundColor: i <= current ? red : border,
              child: Icon(
                i <= current ? Icons.check : Icons.radio_button_unchecked,
                size: 18,
              ),
            ),
            title: Text(labels[i]),
            subtitle: i == current
                ? const Text(
                    'Current status',
                    style: TextStyle(color: Colors.redAccent),
                  )
                : null,
          ),
      ],
    );
  }
}
