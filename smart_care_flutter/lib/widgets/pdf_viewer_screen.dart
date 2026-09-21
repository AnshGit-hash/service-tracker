import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;

import '../core/helpers.dart';
import '../core/pdf_native.dart';
import '../theme/app_theme.dart';
import '../theme/ph_icons.dart';
import 'common.dart';

/// Opens a document from its link: a PDF is shown inside the app, anything else (a photo, say) goes to
/// the phone's own viewer as before.
Future<void> openDocument(BuildContext context, String? url, {String? title}) async {
  if (!isPdfUrl(url)) return openExternalUrl(context, url);
  await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => PdfViewerScreen(url: url!.trim(), title: title)));
}

/// A PDF in the app: fetched, then drawn a page at a time by the phone's own PDF engine. Pinch or
/// double-tap a page to zoom in.
class PdfViewerScreen extends StatefulWidget {
  const PdfViewerScreen({super.key, required this.url, this.title, this.openPdf = openPdfFile});
  final String url;
  final String? title;

  /// How the downloaded file is opened. A test swaps this for a fake, as there is no PDF engine there.
  final PdfOpener openPdf;

  @override
  State<PdfViewerScreen> createState() => _PdfViewerScreenState();
}

class _PdfViewerScreenState extends State<PdfViewerScreen> {
  static const _gap = 10.0;
  static const _side = 10.0;

  PdfDocumentHandle? _doc;
  Directory? _dir;
  String? _error;
  int _page = 0;

  final _scroll = ScrollController();
  final _pointers = <int>{};
  final _zoomed = <int>{};

  /// Pages already drawn, newest last; the oldest are dropped so a long document does not fill the memory.
  final _drawn = <int, Future<Uint8List>>{};
  static const _keepDrawn = 6;

  @override
  void initState() {
    super.initState();
    _scroll.addListener(_trackPage);
    _open();
  }

  @override
  void dispose() {
    _scroll.dispose();
    _doc?.close();
    _dir?.delete(recursive: true).ignore();
    super.dispose();
  }

  Future<void> _open() async {
    setState(() {
      _error = null;
      _doc = null;
    });
    try {
      final res = await http.get(Uri.parse(widget.url)).timeout(const Duration(seconds: 60));
      if (res.statusCode != 200) throw HttpException(res.statusCode == 404 ? 'This document is no longer available.' : 'The server answered ${res.statusCode}.');
      if (!looksLikePdf(res.bodyBytes)) throw const FormatException('This is not a PDF file.');
      _dir ??= await Directory.systemTemp.createTemp('smartcare_pdf_');
      final file = File('${_dir!.path}/document.pdf');
      await file.writeAsBytes(res.bodyBytes, flush: true);
      final doc = await widget.openPdf(file.path);
      if (!mounted) {
        doc.close();
        _dir?.delete(recursive: true).ignore();
        return;
      }
      _drawn.clear();
      setState(() => _doc = doc);
    } catch (e) {
      if (mounted) setState(() => _error = e is HttpException ? e.message : (e is FormatException ? e.message : friendlyError(e)));
    }
  }

  Future<Uint8List> _draw(int index, int width) {
    final known = _drawn.remove(index);
    final future = known ?? _doc!.render(index, width: width);
    _drawn[index] = future; // most recent last
    while (_drawn.length > _keepDrawn) {
      _drawn.remove(_drawn.keys.first);
    }
    future.catchError((Object _) {
      _drawn.remove(index); // try again next time it comes into view
      return Uint8List(0);
    });
    return future;
  }

  /// The page under the middle of the screen.
  void _trackPage() {
    final doc = _doc;
    if (doc == null || !_scroll.hasClients) return;
    final width = _pageWidth;
    if (width <= 0) return;
    var top = _side;
    final middle = _scroll.offset + _scroll.position.viewportDimension / 2;
    var page = 0;
    for (var i = 0; i < doc.pageSizes.length; i++) {
      final bottom = top + width * doc.pageSizes[i].height / doc.pageSizes[i].width;
      page = i;
      if (middle < bottom + _gap / 2) break;
      top = bottom + _gap;
    }
    if (page != _page) setState(() => _page = page);
  }

  double _pageWidth = 0;

  bool get _locked => _pointers.length >= 2 || _zoomed.isNotEmpty;

  @override
  Widget build(BuildContext context) {
    final doc = _doc;
    final pages = doc?.pageSizes.length ?? 0;
    return Scaffold(
      appBar: AppHeader(
        title: widget.title ?? 'Document',
        subtitle: doc == null ? null : (pages == 1 ? '1 page' : 'Page ${_page + 1} of $pages'),
      ),
      body: _error != null ? _failed(_error!) : (doc == null ? _loading() : _pages(doc)),
    );
  }

  Widget _loading() => const Center(child: CircularProgressIndicator());

  Widget _failed(String message) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(PhosphorIconsRegular.filePdf, size: 32, color: AppColors.textMuted(0.4)),
            const SizedBox(height: 12),
            Text(message, textAlign: TextAlign.center, style: TextStyle(fontSize: 12.5, color: AppColors.textMuted(0.6))),
            const SizedBox(height: 18),
            ScButton(label: 'Try again', icon: PhosphorIconsRegular.arrowsClockwise, onTap: _open),
            const SizedBox(height: 9),
            ScButton(label: 'Open outside the app', kind: ScButtonKind.ghost, onTap: () => openExternalUrl(context, widget.url)),
          ],
        ),
      ),
    );
  }

  Widget _pages(PdfDocumentHandle doc) {
    return LayoutBuilder(builder: (context, box) {
      _pageWidth = box.maxWidth - 2 * _side;
      // Sharp enough to read when zoomed in, without holding a huge picture for every page.
      final pixels = (_pageWidth * MediaQuery.devicePixelRatioOf(context) * 1.6).clamp(900.0, 2000.0).round();
      return Listener(
        onPointerDown: (e) {
          if (_pointers.add(e.pointer) && _pointers.length == 2) setState(() {});
        },
        onPointerUp: (e) {
          if (_pointers.remove(e.pointer)) setState(() {});
        },
        onPointerCancel: (e) {
          if (_pointers.remove(e.pointer)) setState(() {});
        },
        child: ListView.separated(
          controller: _scroll,
          // While two fingers are down or a page is zoomed, the touch belongs to the zoom, not to scrolling.
          physics: _locked ? const NeverScrollableScrollPhysics() : const ClampingScrollPhysics(),
          padding: const EdgeInsets.fromLTRB(_side, _side, _side, 32),
          itemCount: doc.pageSizes.length,
          separatorBuilder: (_, _) => const SizedBox(height: _gap),
          itemBuilder: (context, i) => PdfPageView(
            key: ValueKey('pdf-page-$i'),
            aspectRatio: doc.pageSizes[i].width / doc.pageSizes[i].height,
            bytes: _draw(i, pixels),
            onZoomChanged: (zoomed) => setState(() => zoomed ? _zoomed.add(i) : _zoomed.remove(i)),
          ),
        ),
      );
    });
  }
}

/// One page: white paper, pinch or double-tap to zoom, drag to move around while zoomed in.
@visibleForTesting
class PdfPageView extends StatefulWidget {
  const PdfPageView({super.key, required this.aspectRatio, required this.bytes, required this.onZoomChanged});
  final double aspectRatio;
  final Future<Uint8List> bytes;
  final ValueChanged<bool> onZoomChanged;

  @override
  State<PdfPageView> createState() => _PdfPageViewState();
}

class _PdfPageViewState extends State<PdfPageView> {
  static const _tapZoom = 2.5;
  final _controller = TransformationController();
  Offset _tapAt = Offset.zero;

  bool get _isZoomed => _controller.value.getMaxScaleOnAxis() > 1.02;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _settle() {
    if (!_isZoomed) _controller.value = Matrix4.identity();
    widget.onZoomChanged(_isZoomed);
  }

  void _doubleTap() {
    if (_isZoomed) {
      _controller.value = Matrix4.identity();
    } else {
      // Zoom in on the spot that was tapped: that point stays where it is under the finger.
      _controller.value = Matrix4.identity()
        ..translateByDouble(-_tapAt.dx * (_tapZoom - 1), -_tapAt.dy * (_tapZoom - 1), 0, 1)
        ..scaleByDouble(_tapZoom, _tapZoom, 1, 1);
    }
    widget.onZoomChanged(_isZoomed);
  }

  @override
  Widget build(BuildContext context) {
    return AspectRatio(
      aspectRatio: widget.aspectRatio,
      child: ClipRRect(
        borderRadius: BorderRadius.circular(3),
        child: GestureDetector(
          onDoubleTapDown: (d) => _tapAt = d.localPosition,
          onDoubleTap: _doubleTap,
          child: InteractiveViewer(
            transformationController: _controller,
            minScale: 1,
            maxScale: 4,
            onInteractionEnd: (_) => _settle(),
            child: FutureBuilder<Uint8List>(
              future: widget.bytes,
              builder: (context, snap) {
                final bytes = snap.data;
                if (bytes != null && bytes.isNotEmpty) return Image.memory(bytes, fit: BoxFit.fill, gaplessPlayback: true);
                final failed = snap.hasError || (bytes != null && bytes.isEmpty);
                return ColoredBox(
                  color: Colors.white,
                  child: Center(
                    child: failed
                        ? const Icon(PhosphorIconsRegular.warningCircle, color: Colors.black38)
                        : const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2)),
                  ),
                );
              },
            ),
          ),
        ),
      ),
    );
  }
}
