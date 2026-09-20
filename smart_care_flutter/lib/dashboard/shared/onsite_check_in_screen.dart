import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:provider/provider.dart';

import '../../core/helpers.dart';
import '../../core/onsite_photos.dart';
import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/photo_strip.dart';

class _Shot {
  _Shot(this.kind, this.url, this.bytes);
  final VisitPhotoKind kind;
  final String url;
  final Uint8List bytes;
}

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
  final _shots = <_Shot>[];
  final _notes = TextEditingController();
  VisitPhotoKind? _uploading;
  bool _saving = false;

  @override
  void dispose() {
    _notes.dispose();
    super.dispose();
  }

  List<VisitPhotoKind> get _missing => missingVisitPhotoKinds(_shots.map((s) => s.kind));
  bool get _busy => _uploading != null || _saving;

  Future<void> _add(VisitPhotoKind kind) async {
    final source = await showModalBottomSheet<ImageSource>(
      context: context,
      backgroundColor: AppColors.surface,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(leading: const Icon(PhosphorIconsRegular.camera), title: const Text('Take a photo'), onTap: () => Navigator.of(context).pop(ImageSource.camera)),
            ListTile(leading: const Icon(PhosphorIconsRegular.images), title: const Text('Choose from library'), onTap: () => Navigator.of(context).pop(ImageSource.gallery)),
          ],
        ),
      ),
    );
    if (source == null || !mounted) return;
    final session = context.read<AppSession>();

    XFile? picked;
    try {
      picked = await ImagePicker().pickImage(source: source, imageQuality: 75, maxWidth: 1600, maxHeight: 1600);
    } on PlatformException {
      session.showToast(source == ImageSource.camera ? "The camera isn't available. Choose from the library instead." : "Couldn't open the photo library.", error: true);
      return;
    }
    if (picked == null || !mounted) return;

    setState(() => _uploading = kind);
    try {
      final bytes = await File(picked.path).readAsBytes();
      final res = await session.api.uploadBytes(
        path: '/api/upload',
        fieldName: 'file',
        fileName: picked.name,
        bytes: bytes,
        fields: const {'type': 'onsite'},
        contentType: imageContentType(picked.name),
      );
      final url = res.data is Map ? '${(res.data as Map)['fileUrl'] ?? ''}' : '';
      if (url.isEmpty) throw Exception('The upload did not return a link.');
      if (mounted) setState(() => _shots.add(_Shot(kind, url, bytes)));
    } catch (e) {
      session.showToast('${friendlyError(e)} Photos need a connection.', error: true);
    } finally {
      if (mounted) setState(() => _uploading = null);
    }
  }

  Future<void> _start() async {
    if (_missing.isNotEmpty || _busy) return;
    final session = context.read<AppSession>();
    setState(() => _saving = true);
    try {
      await session.api.request(
        'POST',
        '/api/on-site/requests/${recordId(widget.job)}/check-in',
        body: {
          'photos': [for (final s in _shots) {'kind': s.kind.name, 'url': s.url}],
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
          for (final kind in VisitPhotoKind.values) ...[_section(kind), const SizedBox(height: 12)],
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

  Widget _section(VisitPhotoKind kind) {
    final mine = _shots.where((s) => s.kind == kind).toList();
    final required = kRequiredVisitPhotoKinds.contains(kind);
    final done = mine.isNotEmpty;
    return Container(
      padding: const EdgeInsets.all(13),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: done ? AppColors.neutral800 : (required ? AppColors.accent700 : AppColors.neutral800))),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text.rich(TextSpan(children: [
                  TextSpan(text: kVisitPhotoLabels[kind], style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500)),
                  TextSpan(text: required ? '  required' : '  optional', style: TextStyle(fontSize: 11, color: required && !done ? AppColors.accent : AppColors.textMuted(0.4))),
                ])),
              ),
              if (done) const Icon(PhosphorIconsFill.checkCircle, size: 18, color: AppColors.accent),
            ],
          ),
          const SizedBox(height: 3),
          Text(kVisitPhotoHints[kind]!, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5))),
          const SizedBox(height: 10),
          Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              for (final s in mine)
                Stack(
                  clipBehavior: Clip.none,
                  children: [
                    GestureDetector(
                      onTap: () => showPhoto(context, s.url, kVisitPhotoLabels[kind]!),
                      child: ClipRRect(borderRadius: BorderRadius.circular(AppRadius.md), child: Image.memory(s.bytes, width: 76, height: 76, fit: BoxFit.cover)),
                    ),
                    Positioned(
                      right: -6,
                      top: -6,
                      child: GestureDetector(
                        onTap: _busy ? null : () => setState(() => _shots.remove(s)),
                        child: Container(width: 22, height: 22, decoration: BoxDecoration(color: AppColors.bg, shape: BoxShape.circle, border: Border.all(color: AppColors.neutral700)), child: const Icon(PhosphorIconsRegular.x, size: 12)),
                      ),
                    ),
                  ],
                ),
              GestureDetector(
                onTap: _busy ? null : () => _add(kind),
                child: Container(
                  width: 76,
                  height: 76,
                  decoration: BoxDecoration(borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral700)),
                  alignment: Alignment.center,
                  child: _uploading == kind ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2)) : Icon(mine.isEmpty ? PhosphorIconsRegular.camera : PhosphorIconsRegular.plus, size: 22, color: AppColors.textMuted(0.6)),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
