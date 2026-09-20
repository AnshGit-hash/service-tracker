import 'package:flutter/material.dart';

import '../theme/app_theme.dart';

/// A row of small photo thumbnails, each opening full screen on tap.
/// [photos] are `{url, label}`.
class PhotoStrip extends StatelessWidget {
  const PhotoStrip({super.key, required this.photos});
  final List<({String url, String label})> photos;

  @override
  Widget build(BuildContext context) {
    return Wrap(
      spacing: 10,
      runSpacing: 10,
      children: [
        for (final p in photos)
          GestureDetector(
            onTap: () => showPhoto(context, p.url, p.label),
            child: Column(
              children: [
                ClipRRect(
                  borderRadius: BorderRadius.circular(AppRadius.md),
                  child: Image.network(
                    p.url,
                    width: 84,
                    height: 84,
                    fit: BoxFit.cover,
                    loadingBuilder: (context, child, progress) => progress == null ? child : _placeholder(),
                    errorBuilder: (context, _, _) => _placeholder(broken: true),
                  ),
                ),
                const SizedBox(height: 4),
                SizedBox(width: 84, child: Text(p.label, textAlign: TextAlign.center, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 10.5, color: AppColors.textMuted(0.5)))),
              ],
            ),
          ),
      ],
    );
  }

  Widget _placeholder({bool broken = false}) => Container(
    width: 84,
    height: 84,
    color: AppColors.surface,
    alignment: Alignment.center,
    child: Icon(broken ? Icons.broken_image_outlined : Icons.image_outlined, size: 22, color: AppColors.textMuted(0.35)),
  );
}

/// Opens [url] full screen with pinch-to-zoom.
Future<void> showPhoto(BuildContext context, String url, String label) {
  return Navigator.of(context).push(
    MaterialPageRoute(
      fullscreenDialog: true,
      builder: (_) => Scaffold(
        backgroundColor: Colors.black,
        appBar: AppBar(backgroundColor: Colors.black, title: Text(label, style: const TextStyle(fontSize: 15))),
        body: Center(
          child: InteractiveViewer(maxScale: 5, child: Image.network(url, fit: BoxFit.contain, errorBuilder: (context, _, _) => const Text("Couldn't load this photo."))),
        ),
      ),
    ),
  );
}
