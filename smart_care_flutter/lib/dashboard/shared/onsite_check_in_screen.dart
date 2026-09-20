import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/helpers.dart';
import '../../core/onsite_photos.dart';
import '../../core/session.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import 'photo_field.dart';

/// The engineer has reached the customer. Photos of the serial number, the
/// product and the fault are needed before work can start. Pops `true` once
/// work has started.
class OnsiteCheckInScreen extends StatefulWidget {
  const OnsiteCheckInScreen({super.key, required this.job});
  final Map<String, dynamic> job;

  @override
  State<OnsiteCheckInScreen> createState() => _OnsiteCheckInScreenState();
}

class _OnsiteCheckInScreenState extends State<OnsiteCheckInScreen> {
  final _photos = {for (final k in VisitPhotoKind.values) k: <UploadedPhoto>[]};
  final _notes = TextEditingController();
  bool _uploading = false;
  bool _saving = false;

  @override
  void dispose() {
    _notes.dispose();
    super.dispose();
  }

  List<VisitPhotoKind> get _missing => missingVisitPhotoKinds([for (final e in _photos.entries) if (e.value.isNotEmpty) e.key]);
  bool get _busy => _uploading || _saving;

  Future<void> _start() async {
    if (_missing.isNotEmpty || _busy) return;
    final session = context.read<AppSession>();
    setState(() => _saving = true);
    try {
      await session.api.request(
        'POST',
        '/api/on-site/requests/${recordId(widget.job)}/check-in',
        body: {
          'photos': [for (final e in _photos.entries) for (final p in e.value) {'kind': e.key.name, 'url': p.url}],
          'notes': _notes.text.trim(),
        },
      );
      session.showToast('Work started.');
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
    final missing = _missing;
    return Scaffold(
      appBar: AppHeader(title: 'Start work', subtitle: '${widget.job['ticketId'] ?? ''} · ${customer['name'] ?? ''}'),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
        children: [
          const InfoBanner(icon: PhosphorIconsRegular.camera, text: 'Add photos of the serial number, the product and the fault before you begin. They need a connection to upload.'),
          const SizedBox(height: 16),
          for (final kind in VisitPhotoKind.values) ...[
            PhotoField(
              label: kVisitPhotoLabels[kind]!,
              hint: kVisitPhotoHints[kind],
              required: kRequiredVisitPhotoKinds.contains(kind),
              max: kind == VisitPhotoKind.other ? 10 : 3,
              photos: _photos[kind]!,
              onChanged: (list) => setState(() => _photos[kind] = list),
              onBusy: (b) => setState(() => _uploading = b),
            ),
            const SizedBox(height: 12),
          ],
          ScField(label: 'Notes (optional)', controller: _notes, maxLines: 2, hint: 'Anything worth noting on arrival'),
          const SizedBox(height: 18),
          ScButton(
            label: _saving ? 'Starting…' : (missing.isEmpty ? 'Start work' : 'Still needed: ${missing.map((k) => kVisitPhotoLabels[k]!.toLowerCase()).join(', ')}'),
            icon: PhosphorIconsRegular.wrench,
            expand: true,
            onTap: missing.isEmpty && !_busy ? _start : null,
          ),
        ],
      ),
    );
  }
}
