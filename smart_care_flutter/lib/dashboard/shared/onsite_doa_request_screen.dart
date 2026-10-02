import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/helpers.dart';
import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import 'photo_field.dart';

/// The engineer found the product beyond repair and asks the office for a
/// replacement unit. The job then waits for the office to approve it. Pops `true`
/// once requested.
class OnsiteDoaRequestScreen extends StatefulWidget {
  const OnsiteDoaRequestScreen({super.key, required this.job});
  final Map<String, dynamic> job;

  @override
  State<OnsiteDoaRequestScreen> createState() => _OnsiteDoaRequestScreenState();
}

class _OnsiteDoaRequestScreenState extends State<OnsiteDoaRequestScreen> {
  late final _serial = TextEditingController(text: '${(widget.job['productDetails'] as Map?)?['serialNumber'] ?? ''}');
  final _reason = TextEditingController();
  final _notes = TextEditingController();
  List<UploadedPhoto> _photos = [];
  bool _uploading = false;
  bool _saving = false;

  @override
  void dispose() {
    _serial.dispose();
    _reason.dispose();
    _notes.dispose();
    super.dispose();
  }

  bool get _ready => _serial.text.trim().isNotEmpty && _reason.text.trim().length >= 5 && _photos.isNotEmpty;

  Future<void> _send() async {
    if (!_ready || _uploading || _saving) return;
    final session = context.read<AppSession>();
    setState(() => _saving = true);
    try {
      await session.api.request('POST', '/api/on-site/requests/${recordId(widget.job)}/doa', body: {
        'faultySerialNumber': _serial.text.trim(),
        'reason': _reason.text.trim(),
        'notes': _notes.text.trim(),
        'photos': [for (final p in _photos) p.url],
      });
      session.showToast('DOA requested. The office will decide and tell you.');
      if (mounted) Navigator.of(context).pop(true);
    } catch (e) {
      session.showToast(friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final customer = (widget.job['customerDetails'] as Map?) ?? {};
    final product = (widget.job['productDetails'] as Map?) ?? {};
    return Scaffold(
      appBar: AppHeader(title: 'Request a DOA', subtitle: '${widget.job['ticketId'] ?? ''} · ${customer['name'] ?? ''}'),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
        children: [
          const InfoBanner(
            icon: PhosphorIconsRegular.warning,
            text: 'Use this when the product is beyond repair. The office approves it and picks the new unit; you hand it over and close the job with the customer\'s OTP. The job is on hold until then.',
          ),
          const SizedBox(height: 16),
          const SectionLabel('The faulty unit'),
          if ('${product['name'] ?? ''}'.isNotEmpty) Padding(padding: const EdgeInsets.only(bottom: 10), child: Text('${product['name']}${'${product['model'] ?? ''}'.isEmpty ? '' : ' (${product['model']})'}', style: TextStyle(fontSize: 13, color: AppColors.textMuted(0.65)))),
          ScField(label: 'Serial number *', controller: _serial, monospace: true, scan: true, onChanged: (_) => setState(() {})),
          const SizedBox(height: 12),
          ScField(label: 'Why it can\'t be repaired *', controller: _reason, maxLines: 3, hint: 'What is wrong and why repair isn\'t possible', textCapitalization: TextCapitalization.sentences, onChanged: (_) => setState(() {})),
          const SizedBox(height: 12),
          ScField(label: 'Notes for the office (optional)', controller: _notes, maxLines: 2),
          const SizedBox(height: 12),
          PhotoField(
            label: 'Photos of the fault',
            hint: 'Show the damage and the serial label, so the office can approve it.',
            required: true,
            max: 10,
            photos: _photos,
            onChanged: (l) => setState(() => _photos = l),
            onBusy: (b) => setState(() => _uploading = b),
          ),
          const SizedBox(height: 18),
          ScButton(label: _saving ? 'Sending…' : 'Send DOA request', icon: PhosphorIconsRegular.paperPlaneTilt, expand: true, onTap: _ready && !_uploading && !_saving ? _send : null),
        ],
      ),
    );
  }
}
