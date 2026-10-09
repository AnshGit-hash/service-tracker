import 'dart:io';

import 'package:path_provider/path_provider.dart';

/// Removes files the app leaves in its temp / cache directories: exported
/// spreadsheets and CSVs (customer names, phones, serials), downloaded PDFs,
/// picked photos. Never throws: cleanup is best effort.
class LocalCleanup {
  /// Everything in the temp directory (used on sign-out).
  static Future<void> clearTemp() async {
    await _clear(all: true);
    // The PDF viewer keeps its files in the system temp dir (a different folder on iOS).
    try {
      await for (final e in Directory.systemTemp.list(followLinks: false)) {
        if (e.uri.pathSegments.where((s) => s.isNotEmpty).last.startsWith('smartcare_pdf_')) {
          try {
            await e.delete(recursive: true);
          } catch (_) {}
        }
      }
    } catch (_) {}
  }

  /// Only stale export files (used at start-up, so a share that was still
  /// reading the file when the app was last open has long since finished).
  static Future<void> clearOldExports() => _clear(all: false);

  static Future<void> _clear({required bool all}) async {
    try {
      final dir = await getTemporaryDirectory();
      if (!await dir.exists()) return;
      await for (final entity in dir.list(followLinks: false)) {
        try {
          final name = entity.uri.pathSegments.where((s) => s.isNotEmpty).last.toLowerCase();
          final isExport = name.endsWith('.xlsx') || name.endsWith('.csv') || name.endsWith('.pdf');
          if (all || isExport) await entity.delete(recursive: true);
        } catch (_) {}
      }
    } catch (_) {
      // No temp dir (unit tests) or a platform error: nothing to clean.
    }
  }
}
