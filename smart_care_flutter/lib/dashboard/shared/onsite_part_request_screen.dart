import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/helpers.dart';
import '../../core/onsite_parts.dart';
import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import 'photo_field.dart';

class _Row {
  final name = TextEditingController();
  int quantity = 1;
}

/// The engineer needs a part to finish the repair. The job then waits for the
/// office to price and send it. Pops `true` once requested.
class OnsitePartRequestScreen extends StatefulWidget {
  const OnsitePartRequestScreen({super.key, required this.job});
  final Map<String, dynamic> job;

  @override
  State<OnsitePartRequestScreen> createState() => _OnsitePartRequestScreenState();
}

class _OnsitePartRequestScreenState extends State<OnsitePartRequestScreen> {
  final _rows = [_Row()];
  final _notes = TextEditingController();
  List<UploadedPhoto> _photos = [];
  bool _uploading = false;
  bool _saving = false;

  @override
  void dispose() {
    for (final r in _rows) {
      r.name.dispose();
    }
    _notes.dispose();
    super.dispose();
  }

  bool get _ready => _rows.any((r) => r.name.text.trim().length >= 2) && _rows.every((r) => r.name.text.trim().isEmpty || r.name.text.trim().length >= 2);

  Future<void> _send() async {
    if (!_ready || _uploading || _saving) return;
    final session = context.read<AppSession>();
    setState(() => _saving = true);
    try {
      await session.api.request('POST', '/api/on-site/requests/${recordId(widget.job)}/part-requests', body: {
        'items': [for (final r in _rows) if (r.name.text.trim().isNotEmpty) {'name': r.name.text.trim(), 'quantity': r.quantity}],
        'notes': _notes.text.trim(),
        'photos': [for (final p in _photos) p.url],
      });
      session.showToast('Part requested. The office will price it.');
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
    final decision = effectiveWarrantyOf(widget.job);
    return Scaffold(
      appBar: AppHeader(title: 'Request a part', subtitle: '${widget.job['ticketId'] ?? ''} · ${customer['name'] ?? ''}'),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
        children: [
          InfoBanner(
            icon: PhosphorIconsRegular.package,
            text: decision == 'in_warranty'
                ? 'This product is in warranty, so the part cost is covered. The office will confirm and send the part. The job is on hold until it arrives.'
                : 'This product is out of warranty, so the customer pays for the part and the service. The office will tell you how much to collect. The job is on hold until the part arrives.',
          ),
          const SizedBox(height: 16),
          const SectionLabel('Parts needed'),
          for (var i = 0; i < _rows.length; i++) ...[
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  ScField(label: 'Part ${i + 1}', controller: _rows[i].name, hint: 'e.g. Compressor, capacitor 35µF', textCapitalization: TextCapitalization.sentences, onChanged: (_) => setState(() {})),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Text('Quantity', style: TextStyle(fontSize: 12.5, color: AppColors.textMuted(0.65))),
                      const Spacer(),
                      _StepButton(icon: PhosphorIconsRegular.minus, onTap: _rows[i].quantity > 1 ? () => setState(() => _rows[i].quantity--) : null),
                      SizedBox(width: 38, child: Text('${_rows[i].quantity}', textAlign: TextAlign.center, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500))),
                      _StepButton(icon: PhosphorIconsRegular.plus, onTap: _rows[i].quantity < 99 ? () => setState(() => _rows[i].quantity++) : null),
                      if (_rows.length > 1) ...[
                        const SizedBox(width: 10),
                        _StepButton(
                          icon: PhosphorIconsRegular.trash,
                          onTap: () => setState(() {
                            _rows.removeAt(i).name.dispose();
                          }),
                        ),
                      ],
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(height: 10),
          ],
          if (_rows.length < 20) ScButton(label: 'Add another part', icon: PhosphorIconsRegular.plus, kind: ScButtonKind.secondary, expand: true, onTap: () => setState(() => _rows.add(_Row()))),
          const SizedBox(height: 16),
          ScField(label: 'Notes for the office (optional)', controller: _notes, maxLines: 2, hint: 'Model, part number, how urgent…'),
          const SizedBox(height: 12),
          PhotoField(label: 'Photos of the part or fault', hint: 'Helps the office order the right one.', max: 5, photos: _photos, onChanged: (l) => setState(() => _photos = l), onBusy: (b) => setState(() => _uploading = b)),
          const SizedBox(height: 18),
          ScButton(label: _saving ? 'Sending…' : 'Send request', icon: PhosphorIconsRegular.paperPlaneTilt, expand: true, onTap: _ready && !_uploading && !_saving ? _send : null),
        ],
      ),
    );
  }
}

class _StepButton extends StatelessWidget {
  const _StepButton({required this.icon, required this.onTap});
  final IconData icon;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) => GestureDetector(
        onTap: onTap,
        child: Container(width: 32, height: 32, decoration: BoxDecoration(borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral700)), child: Icon(icon, size: 16, color: onTap == null ? AppColors.textMuted(0.25) : AppColors.text)),
      );
}
