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
import '../../widgets/photo_strip.dart';

/// A photo that has been uploaded. [bytes] is set for photos picked on this
/// device (shown instantly); photos already on the server only have a [url].
class UploadedPhoto {
  UploadedPhoto(this.url, [this.bytes]);
  final String url;
  final Uint8List? bytes;
}

/// Asks camera or library, picks a photo, and uploads it to the job-photo
/// storage (needs a connection). Null if cancelled or it failed (the user is told why).
Future<UploadedPhoto?> pickAndUploadPhoto(BuildContext context, {void Function(bool busy)? onBusy}) async {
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
  if (source == null || !context.mounted) return null;
  final session = context.read<AppSession>();

  XFile? picked;
  try {
    picked = await ImagePicker().pickImage(source: source, imageQuality: 75, maxWidth: 1600, maxHeight: 1600, requestFullMetadata: false);
  } on PlatformException {
    session.showToast(source == ImageSource.camera ? "The camera isn't available. Choose from the library instead." : "Couldn't open the photo library.", error: true);
    return null;
  }
  if (picked == null) return null;

  onBusy?.call(true);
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
    return UploadedPhoto(url, bytes);
  } catch (e) {
    session.showToast('${friendlyError(e)} Photos need a connection.', error: true);
    return null;
  } finally {
    onBusy?.call(false);
  }
}

/// A card with a label, a hint, thumbnails of the photos so far and an add
/// button. Used for every photo the engineer adds (visit, invoice, damage, parts).
class PhotoField extends StatefulWidget {
  const PhotoField({super.key, required this.label, required this.photos, required this.onChanged, this.hint, this.max = 1, this.required = false, this.onBusy});
  final String label;
  final String? hint;
  final List<UploadedPhoto> photos;
  final ValueChanged<List<UploadedPhoto>> onChanged;
  final int max;
  final bool required;

  /// Called when an upload starts and ends, so the screen can hold its submit button.
  final ValueChanged<bool>? onBusy;

  @override
  State<PhotoField> createState() => _PhotoFieldState();
}

class _PhotoFieldState extends State<PhotoField> {
  bool _uploading = false;

  Future<void> _add() async {
    final photo = await pickAndUploadPhoto(context, onBusy: (b) {
      if (mounted) setState(() => _uploading = b);
      widget.onBusy?.call(b);
    });
    if (photo != null && mounted) widget.onChanged([...widget.photos, photo]);
  }

  @override
  Widget build(BuildContext context) {
    final photos = widget.photos;
    final done = photos.isNotEmpty;
    final full = photos.length >= widget.max;
    return Container(
      padding: const EdgeInsets.all(13),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(AppRadius.md),
        border: Border.all(color: done ? AppColors.neutral800 : (widget.required ? AppColors.accent700 : AppColors.neutral800)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text.rich(
                  TextSpan(children: [
                    TextSpan(text: widget.label, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500)),
                    TextSpan(text: widget.required ? '  required' : '  optional', style: TextStyle(fontSize: 11, color: widget.required && !done ? AppColors.accent : AppColors.textMuted(0.4))),
                  ]),
                ),
              ),
              if (done && widget.required) const Icon(PhosphorIconsFill.checkCircle, size: 18, color: AppColors.accent),
            ],
          ),
          if (widget.hint != null) ...[
            const SizedBox(height: 3),
            Text(widget.hint!, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5))),
          ],
          const SizedBox(height: 10),
          Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              for (final p in photos)
                Stack(
                  clipBehavior: Clip.none,
                  children: [
                    GestureDetector(
                      onTap: () => showPhoto(context, p.url, widget.label),
                      child: ClipRRect(
                        borderRadius: BorderRadius.circular(AppRadius.md),
                        child: p.bytes != null ? Image.memory(p.bytes!, width: 76, height: 76, fit: BoxFit.cover) : Image.network(p.url, width: 76, height: 76, fit: BoxFit.cover, errorBuilder: (context, _, _) => Container(width: 76, height: 76, color: AppColors.bg, child: const Icon(Icons.broken_image_outlined, size: 20))),
                      ),
                    ),
                    Positioned(
                      right: -6,
                      top: -6,
                      child: GestureDetector(
                        onTap: _uploading ? null : () => widget.onChanged([...photos]..remove(p)),
                        child: Container(width: 22, height: 22, decoration: BoxDecoration(color: AppColors.bg, shape: BoxShape.circle, border: Border.all(color: AppColors.neutral700)), child: const Icon(PhosphorIconsRegular.x, size: 12)),
                      ),
                    ),
                  ],
                ),
              if (!full)
                GestureDetector(
                  onTap: _uploading ? null : _add,
                  child: Container(
                    width: 76,
                    height: 76,
                    decoration: BoxDecoration(borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral700)),
                    alignment: Alignment.center,
                    child: _uploading ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2)) : Icon(photos.isEmpty ? PhosphorIconsRegular.camera : PhosphorIconsRegular.plus, size: 22, color: AppColors.textMuted(0.6)),
                  ),
                ),
            ],
          ),
        ],
      ),
    );
  }
}
