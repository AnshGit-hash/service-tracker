import 'package:flutter/services.dart';

/// Showing a PDF inside the app, with the phone's own PDF engine (PDFKit on iOS, PdfRenderer on
/// Android): nothing to download beyond the file itself and nothing added to the app. The native side
/// is `smartcare/pdf` (see AppDelegate.swift and MainActivity.kt).
const _channel = MethodChannel('smartcare/pdf');

/// A PDF file the phone can draw, page by page.
abstract class PdfDocumentHandle {
  /// Each page's size, in points (1/72 inch), as it is shown (a page turned on its side is already swapped).
  List<Size> get pageSizes;

  /// Page [index] (from 0) as PNG bytes, [width] pixels wide. Height follows the page's shape.
  Future<Uint8List> render(int index, {required int width});

  /// Lets the phone free what it holds for this file. The handle is not usable afterwards.
  Future<void> close();
}

/// Opens a PDF from a file on the phone.
typedef PdfOpener = Future<PdfDocumentHandle> Function(String path);

/// The phone's own engine. Throws a [PlatformException] when the file is not a PDF it can open (damaged,
/// password-protected), or [MissingPluginException] where the platform has none (a test, or the web).
Future<PdfDocumentHandle> openPdfFile(String path) async {
  final pages = await _channel.invokeListMethod<List<Object?>>('open', {'path': path});
  if (pages == null || pages.isEmpty) throw PlatformException(code: 'bad_pdf', message: 'The PDF has no pages.');
  return _NativePdf(path, [for (final p in pages) Size((p[0] as num).toDouble(), (p[1] as num).toDouble())]);
}

class _NativePdf implements PdfDocumentHandle {
  _NativePdf(this.path, this.pageSizes);
  final String path;
  @override
  final List<Size> pageSizes;

  @override
  Future<Uint8List> render(int index, {required int width}) async {
    final bytes = await _channel.invokeMethod<Uint8List>('render', {'path': path, 'index': index, 'width': width});
    if (bytes == null) throw PlatformException(code: 'bad_pdf', message: 'The page could not be drawn.');
    return bytes;
  }

  @override
  Future<void> close() async {
    try {
      await _channel.invokeMethod<void>('close', {'path': path});
    } on PlatformException {
      // Already gone: nothing to free.
    } on MissingPluginException {
      // No engine here, so nothing was opened.
    }
  }
}

/// Whether [url] points at a PDF, judging by its file name (the query string, if any, is ignored).
bool isPdfUrl(String? url) {
  final uri = Uri.tryParse((url ?? '').trim());
  return uri != null && uri.path.toLowerCase().endsWith('.pdf');
}

/// Whether [bytes] start like a PDF file. Some servers answer a missing document with an HTML page.
bool looksLikePdf(List<int> bytes) {
  // The header may follow a few stray bytes, but always sits within the first kilobyte.
  final head = String.fromCharCodes(bytes.take(1024));
  return head.contains('%PDF-');
}
