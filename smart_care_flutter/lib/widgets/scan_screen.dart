import 'dart:async';
import 'dart:io';

import 'package:camera/camera.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../core/barcode_pick.dart';
import '../core/serial_ocr.dart';
import '../core/text_reader.dart';
import '../theme/app_theme.dart';
import '../theme/ph_icons.dart';
import 'common.dart';
import 'gallery_scan.dart';

/// Opens the camera and resolves to the serial number / code it reads, or to whatever the user types
/// instead. Null if they back out.
///
/// Two ways to read: **Scan code** (QR codes and barcodes, only the one inside the frame) and
/// **Read text** (the user puts the printed serial number in a box and it is read off the picture).
Future<String?> scanCode(BuildContext context, {String title = 'Scan serial or RMA', String hint = 'Put the barcode or QR code inside the frame.'}) {
  return Navigator.of(context).push<String>(MaterialPageRoute(fullscreenDialog: true, builder: (_) => ScanScreen(title: title, hint: hint)));
}

/// Whether [value] looks like an RMA code (`2026-DF8FC0`), as opposed to a
/// serial number. Used to jump straight to an RMA after a scan.
/// New codes are `YYYY-` plus 6 characters (the server may lengthen this to 8) from the
/// unambiguous alphabet ABCDEFGHJKLMNPQRSTUVWXYZ23456789; older codes are 6 hex digits.
final RegExp _rmaCodePattern = RegExp(r'^\d{4}-(?:[A-HJ-NP-Z2-9]{6,8}|[0-9A-F]{6})$', caseSensitive: false);
bool looksLikeRmaCode(String value) => _rmaCodePattern.hasMatch(value.trim());

/// The barcode types worth reading on a product label. Fewer than "everything" means fewer wrong reads.
const _formats = <BarcodeFormat>[
  BarcodeFormat.qrCode,
  BarcodeFormat.code128,
  BarcodeFormat.code39,
  BarcodeFormat.code93,
  BarcodeFormat.codabar,
  BarcodeFormat.ean13,
  BarcodeFormat.ean8,
  BarcodeFormat.itf14,
  BarcodeFormat.upcA,
  BarcodeFormat.upcE,
  BarcodeFormat.dataMatrix,
  BarcodeFormat.pdf417,
  BarcodeFormat.aztec,
];

String _formatName(BarcodeFormat f) => switch (f) {
      BarcodeFormat.qrCode => 'QR code',
      BarcodeFormat.code128 => 'Code 128',
      BarcodeFormat.code39 => 'Code 39',
      BarcodeFormat.code93 => 'Code 93',
      BarcodeFormat.codabar => 'Codabar',
      BarcodeFormat.ean13 => 'EAN-13',
      BarcodeFormat.ean8 => 'EAN-8',
      BarcodeFormat.itf14 => 'ITF',
      BarcodeFormat.upcA => 'UPC-A',
      BarcodeFormat.upcE => 'UPC-E',
      BarcodeFormat.dataMatrix => 'Data Matrix',
      BarcodeFormat.pdf417 => 'PDF417',
      BarcodeFormat.aztec => 'Aztec',
      _ => '',
    };

enum _Mode { code, text }

class ScanScreen extends StatefulWidget {
  const ScanScreen({super.key, required this.title, required this.hint, this.gallery = const GalleryTools()});
  final String title;
  final String hint;

  /// What picking a picture from the gallery uses. A test swaps it.
  final GalleryTools gallery;
  @override
  State<ScanScreen> createState() => _ScanScreenState();
}

class _ScanScreenState extends State<ScanScreen> {
  /// Null for a moment while one camera is let go of and the other starts.
  _Mode? _mode = _Mode.code;
  bool _done = false;

  @override
  void initState() {
    super.initState();
    // The frame and the box are laid out for an upright phone.
    SystemChrome.setPreferredOrientations(const [DeviceOrientation.portraitUp]);
  }

  @override
  void dispose() {
    SystemChrome.setPreferredOrientations(const []);
    super.dispose();
  }

  void _finish(String value) {
    final v = value.trim();
    if (_done || v.isEmpty) return;
    _done = true;
    HapticFeedback.mediumImpact();
    Navigator.of(context).pop(v);
  }

  /// One camera at a time: let the first go before the other starts.
  Future<void> _switchTo(_Mode mode) async {
    if (_mode == mode) return;
    setState(() => _mode = null);
    await Future<void>.delayed(const Duration(milliseconds: 400));
    if (mounted) setState(() => _mode = mode);
  }

  bool _reading = false;

  void _say(String message) => ScaffoldMessenger.maybeOf(context)?.showSnackBar(SnackBar(content: Text(message)));

  /// A picture of the sticker from the gallery: its barcodes first, and its text when they are unclear.
  Future<void> _fromGallery() async {
    if (_reading) return;
    final value = await scanFromGallery(context, tools: widget.gallery, say: _say, busy: (b) {
      if (mounted) setState(() => _reading = b);
    });
    if (value != null) _finish(value);
  }

  Future<void> _typeInstead() async {
    final text = TextEditingController();
    final value = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        backgroundColor: AppColors.surface,
        title: const Text('Type the code', style: TextStyle(fontSize: 16)),
        content: TextField(
          controller: text,
          autofocus: true,
          textCapitalization: TextCapitalization.characters,
          style: const TextStyle(fontFamily: 'Menlo', fontFamilyFallback: ['monospace']),
          decoration: const InputDecoration(hintText: 'Serial number or RMA code'),
          onSubmitted: (v) => Navigator.of(context).pop(v),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Cancel')),
          TextButton(onPressed: () => Navigator.of(context).pop(text.text), child: const Text('Use this')),
        ],
      ),
    );
    text.dispose();
    if (value != null) _finish(value);
  }

  @override
  Widget build(BuildContext context) {
    final mode = _mode;
    return Scaffold(
      backgroundColor: AppColors.bg,
      body: Stack(children: [
        Positioned.fill(child: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 8, 20, 8),
              child: Row(children: [
                _RoundButton(icon: PhosphorIconsRegular.x, onTap: () => Navigator.of(context).pop()),
                const SizedBox(width: 12),
                Expanded(child: Text(widget.title, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500))),
              ]),
            ),
            Expanded(
              child: switch (mode) {
                _Mode.code => _CodeView(onValue: _finish),
                _Mode.text => _TextView(onValue: _finish),
                null => const Center(child: SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2, color: AppColors.accent))),
              },
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(24, 12, 24, 20),
              child: Column(
                children: [
                  Text(
                    mode == _Mode.text ? 'Put the printed serial number inside the box, then tap the round button.' : widget.hint,
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12.5, height: 1.4, color: AppColors.textMuted(0.6)),
                  ),
                  const SizedBox(height: 14),
                  _ModeToggle(mode: mode ?? _Mode.code, onChanged: _switchTo),
                  const SizedBox(height: 10),
                  Row(children: [
                    Expanded(child: ScButton(label: 'From gallery', icon: PhosphorIconsRegular.image, kind: ScButtonKind.secondary, expand: true, onTap: _fromGallery)),
                    const SizedBox(width: 10),
                    Expanded(child: ScButton(label: 'Type it', icon: PhosphorIconsRegular.keyboard, kind: ScButtonKind.secondary, expand: true, onTap: _typeInstead)),
                  ]),
                ],
              ),
            ),
          ],
        ),
      )),
        if (_reading)
          Positioned.fill(
            child: ColoredBox(
              color: AppColors.bg.withValues(alpha: 0.85),
              child: const Center(
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2, color: AppColors.accent)),
                  SizedBox(height: 14),
                  Text('Reading the picture…', style: TextStyle(fontSize: 13)),
                ]),
              ),
            ),
          ),
      ]),
    );
  }
}

/// Barcode / QR mode.
///
/// Only what is inside the frame is read, so on a sticker with several barcodes the camera cannot
/// pick up the wrong one from the edge of the picture. If more than one barcode is inside the frame
/// they are all listed, likeliest serial number first, and the user taps the right one.
class _CodeView extends StatefulWidget {
  const _CodeView({required this.onValue});
  final ValueChanged<String> onValue;

  @override
  State<_CodeView> createState() => _CodeViewState();
}

class _CodeViewState extends State<_CodeView> with SingleTickerProviderStateMixin {
  // A phone camera reads a thin barcode far better at 1080p than at the 640x480 Android defaults to.
  final _controller = MobileScannerController(
    formats: _formats,
    cameraResolution: const Size(1920, 1080),
    autoZoom: true,
    detectionSpeed: DetectionSpeed.normal,
    detectionTimeoutMs: 150,
  );
  late final AnimationController _line = AnimationController(vsync: this, duration: const Duration(milliseconds: 1700))..repeat(reverse: true);
  final _seen = BarcodeCollector();
  Timer? _settle;
  List<String>? _choices;
  bool _torch = false;

  @override
  void dispose() {
    _settle?.cancel();
    _line.dispose();
    _controller.dispose();
    super.dispose();
  }

  void _onDetect(BarcodeCapture capture) {
    if (_choices != null) return; // the user is choosing
    for (final b in capture.barcodes) {
      _seen.add(b.rawValue ?? b.displayValue, format: _formatName(b.format));
    }
    // Wait a moment to see everything in the frame instead of taking whichever decoded first.
    if (!_seen.isEmpty) _settle ??= Timer(const Duration(milliseconds: 900), _settled);
  }

  void _settled() {
    _settle = null;
    final one = _seen.single;
    if (one != null) {
      widget.onValue(one);
    } else if (!_seen.isEmpty) {
      setState(() => _choices = _seen.ranked());
    }
  }

  void _scanAgain() {
    _seen.clear();
    setState(() => _choices = null);
  }

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (context, box) {
      final width = (box.maxWidth - 48).clamp(200.0, 360.0);
      const height = 150.0;
      final frame = Rect.fromCenter(center: Offset(box.maxWidth / 2, box.maxHeight * 0.42), width: width, height: height);
      return Stack(
        fit: StackFit.expand,
        children: [
          MobileScanner(
            controller: _controller,
            scanWindow: frame,
            onDetect: _onDetect,
            errorBuilder: (context, error) => _Unavailable(denied: error.errorCode == MobileScannerErrorCode.permissionDenied),
          ),
          // The frame only makes sense while there is a camera to aim.
          ValueListenableBuilder<MobileScannerState>(
            valueListenable: _controller,
            builder: (context, state, _) => state.error != null
                ? const SizedBox.shrink()
                : Stack(fit: StackFit.expand, children: [
                    IgnorePointer(child: CustomPaint(painter: _DimAround(frame))),
                    Positioned.fromRect(rect: frame, child: _Frame(line: _line)),
                    Positioned(
                      top: 6,
                      right: 20,
                      child: _RoundButton(
                        icon: _torch ? PhosphorIconsFill.lightning : PhosphorIconsRegular.lightning,
                        onTap: () async {
                          try {
                            await _controller.toggleTorch();
                            setState(() => _torch = !_torch);
                          } catch (_) {}
                        },
                      ),
                    ),
                  ]),
          ),
          if (_choices != null)
            Align(
              alignment: Alignment.bottomCenter,
              child: BarcodeChoices(values: _choices!, formatOf: _seen.formatOf, onPick: widget.onValue, onAgain: _scanAgain),
            ),
        ],
      );
    });
  }
}

/// Several barcodes were inside the frame: which one is it?
@visibleForTesting
class BarcodeChoices extends StatelessWidget {
  const BarcodeChoices({super.key, required this.values, required this.formatOf, required this.onPick, required this.onAgain});
  final List<String> values;
  final String? Function(String value) formatOf;
  final ValueChanged<String> onPick;
  final VoidCallback onAgain;

  @override
  Widget build(BuildContext context) {
    return Container(
      constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.5),
      decoration: const BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.vertical(top: Radius.circular(AppRadius.lg))),
      padding: const EdgeInsets.fromLTRB(18, 16, 18, 14),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('${values.length} barcodes in the frame', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500)),
          const SizedBox(height: 2),
          Text('Tap the serial number.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.6))),
          const SizedBox(height: 10),
          Flexible(
            child: ListView(
              shrinkWrap: true,
              children: [
                for (var i = 0; i < values.length; i++)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Material(
                      color: Colors.transparent,
                      child: InkWell(
                        onTap: () => onPick(values[i]),
                        borderRadius: BorderRadius.circular(AppRadius.md),
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
                          decoration: BoxDecoration(
                            borderRadius: BorderRadius.circular(AppRadius.md),
                            border: Border.all(color: i == 0 ? AppColors.accent : AppColors.divider),
                          ),
                          child: Row(
                            children: [
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(values[i], style: const TextStyle(fontSize: 14, fontFamily: 'Menlo', fontFamilyFallback: ['monospace'], letterSpacing: 0.3)),
                                    if ((formatOf(values[i]) ?? '').isNotEmpty) Text(formatOf(values[i])!, style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.5))),
                                  ],
                                ),
                              ),
                              if (i == 0) const ScTag('Likeliest', small: true),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 4),
          ScButton(label: 'Scan again', icon: PhosphorIconsRegular.arrowClockwise, kind: ScButtonKind.secondary, expand: true, onTap: onAgain),
        ],
      ),
    );
  }
}

/// Text mode: the camera with a box; the user puts the printed serial number in it, taps the button,
/// and what is written inside the box is read off the picture.
class _TextView extends StatefulWidget {
  const _TextView({required this.onValue});
  final ValueChanged<String> onValue;

  @override
  State<_TextView> createState() => _TextViewState();
}

class _TextViewState extends State<_TextView> {
  /// The box, as fractions of the camera picture (the same numbers crop the photo afterwards).
  static const _boxW = 0.88, _boxH = 0.15;

  CameraController? _camera;
  bool _denied = false;
  bool _failed = false;
  bool _busy = false;
  bool _torch = false;

  @override
  void initState() {
    super.initState();
    _start();
  }

  Future<void> _start() async {
    try {
      final cameras = await availableCameras();
      if (cameras.isEmpty) {
        if (mounted) setState(() => _failed = true);
        return;
      }
      final back = cameras.firstWhere((c) => c.lensDirection == CameraLensDirection.back, orElse: () => cameras.first);
      final camera = CameraController(back, ResolutionPreset.veryHigh, enableAudio: false, imageFormatGroup: ImageFormatGroup.jpeg);
      await camera.initialize();
      try {
        await camera.lockCaptureOrientation(DeviceOrientation.portraitUp);
        await camera.setFocusMode(FocusMode.auto);
      } catch (_) {
        // Nice to have; the picture is corrected afterwards either way.
      }
      if (!mounted) {
        await camera.dispose();
        return;
      }
      setState(() => _camera = camera);
    } on CameraException catch (e) {
      if (mounted) setState(() => e.code.startsWith('CameraAccess') ? _denied = true : _failed = true);
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  @override
  void dispose() {
    _camera?.dispose();
    super.dispose();
  }

  Future<void> _toggleTorch() async {
    try {
      await _camera!.setFlashMode(_torch ? FlashMode.off : FlashMode.torch);
      setState(() => _torch = !_torch);
    } catch (_) {}
  }

  void _say(String message) => ScaffoldMessenger.maybeOf(context)?.showSnackBar(SnackBar(content: Text(message)));

  Future<void> _capture() async {
    final camera = _camera;
    if (camera == null || _busy) return;
    setState(() => _busy = true);
    final temp = <String>[];
    try {
      final shot = await camera.takePicture();
      temp.add(shot.path);
      const box = (widthFraction: _boxW, heightFraction: _boxH, centerX: 0.5, centerY: 0.5);
      var used = await prepareForReading(shot.path, box: box);
      temp.add(used);
      var lines = await readTextLines(used);
      var candidates = serialCandidates(lines);
      var wholePicture = false;
      if (candidates.isEmpty) {
        // Nothing in the box: the serial number may be just outside it. Read the whole picture instead.
        used = await prepareForReading(shot.path);
        temp.add(used);
        lines = await readTextLines(used);
        candidates = serialCandidates(lines);
        wholePicture = true;
      }
      if (!mounted) return;
      final chosen = await showModalBottomSheet<String>(
        context: context,
        isScrollControlled: true,
        backgroundColor: AppColors.surface,
        shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(AppRadius.lg))),
        builder: (_) => ReadingSheet(imagePath: used, candidates: candidates, lines: lines, wholePicture: wholePicture),
      );
      if (chosen != null && chosen.trim().isNotEmpty) widget.onValue(chosen.trim());
    } on MissingPluginException {
      _say("Reading text isn't available on this device. Scan the barcode or type it instead.");
    } on PlatformException catch (e) {
      _say(e.message ?? 'The text could not be read. Try again.');
    } catch (_) {
      _say('The text could not be read. Try again.');
    } finally {
      for (final p in temp) {
        try {
          File(p).deleteSync();
        } catch (_) {}
      }
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_denied || _failed) return _Unavailable(denied: _denied);
    final camera = _camera;
    if (camera == null || !camera.value.isInitialized) {
      return const Center(child: SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2, color: AppColors.accent)));
    }
    final ratio = camera.value.aspectRatio;
    final portraitRatio = ratio > 1 ? 1 / ratio : ratio;
    return Stack(
      fit: StackFit.expand,
      children: [
        Center(
          // The preview at its own shape, so the box is the same share of the preview as of the photo.
          child: AspectRatio(
            aspectRatio: portraitRatio,
            child: Stack(
              fit: StackFit.expand,
              children: [
                CameraPreview(camera),
                LayoutBuilder(builder: (context, c) {
                  final rect = Rect.fromCenter(center: Offset(c.maxWidth / 2, c.maxHeight / 2), width: c.maxWidth * _boxW, height: c.maxHeight * _boxH);
                  return Stack(fit: StackFit.expand, children: [
                    IgnorePointer(child: CustomPaint(painter: _DimAround(rect))),
                    Positioned.fromRect(rect: rect, child: const IgnorePointer(child: _Box())),
                  ]);
                }),
              ],
            ),
          ),
        ),
        Positioned(top: 6, right: 20, child: _RoundButton(icon: _torch ? PhosphorIconsFill.lightning : PhosphorIconsRegular.lightning, onTap: _toggleTorch)),
        Positioned(
          left: 0,
          right: 0,
          bottom: 14,
          child: Center(
            child: GestureDetector(
              onTap: _capture,
              child: Container(
                width: 68,
                height: 68,
                decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: AppColors.text, width: 3)),
                padding: const EdgeInsets.all(5),
                child: Container(
                  decoration: BoxDecoration(shape: BoxShape.circle, color: _busy ? AppColors.textMuted(0.4) : AppColors.text),
                  child: _busy ? const Padding(padding: EdgeInsets.all(18), child: CircularProgressIndicator(strokeWidth: 2.5, color: AppColors.bg)) : null,
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

/// What was read: the likeliest serial numbers to tap, the text to fix a character in, and the rest of
/// the text found in case the serial number is one of those lines.
@visibleForTesting
class ReadingSheet extends StatefulWidget {
  const ReadingSheet({super.key, required this.imagePath, required this.candidates, required this.lines, required this.wholePicture});
  final String imagePath;
  final List<String> candidates;
  final List<String> lines;
  final bool wholePicture;

  @override
  State<ReadingSheet> createState() => ReadingSheetState();
}

class ReadingSheetState extends State<ReadingSheet> {
  late final _text = TextEditingController(text: widget.candidates.isEmpty ? '' : widget.candidates.first);

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  void _use(String value) => setState(() => _text.text = value);

  @override
  Widget build(BuildContext context) {
    final found = widget.candidates.isNotEmpty;
    final others = [for (final l in widget.lines) if (l.trim().isNotEmpty && !widget.candidates.contains(l.trim().toUpperCase())) l.trim()];
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SafeArea(
        top: false,
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 18, 20, 16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(found ? 'Is this the serial number?' : "Couldn't find a serial number", style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w500)),
              const SizedBox(height: 4),
              Text(
                found
                    ? (widget.wholePicture ? 'Nothing was readable inside the box, so this is from the whole picture. Check it against the label.' : 'Check it against the label; fix any character that was misread.')
                    : 'Try again with the serial number filling the box, in good light, or type it.',
                style: TextStyle(fontSize: 12, height: 1.4, color: AppColors.textMuted(0.6)),
              ),
              const SizedBox(height: 12),
              ClipRRect(
                borderRadius: BorderRadius.circular(AppRadius.md),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxHeight: 110),
                  child: Image.file(File(widget.imagePath), width: double.infinity, fit: BoxFit.cover, errorBuilder: (_, _, _) => const SizedBox(height: 40)),
                ),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _text,
                textCapitalization: TextCapitalization.characters,
                style: const TextStyle(fontSize: 16, fontFamily: 'Menlo', fontFamilyFallback: ['monospace'], letterSpacing: 0.4),
                decoration: const InputDecoration(labelText: 'Serial number', isDense: true),
              ),
              if (widget.candidates.length > 1) ...[
                const SizedBox(height: 10),
                Text('Other likely', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.55))),
                const SizedBox(height: 6),
                Wrap(spacing: 8, runSpacing: 8, children: [for (final c in widget.candidates.skip(1)) _Pill(text: c, onTap: () => _use(c))]),
              ],
              if (others.isNotEmpty) ...[
                const SizedBox(height: 10),
                Theme(
                  data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
                  child: ExpansionTile(
                    tilePadding: EdgeInsets.zero,
                    childrenPadding: EdgeInsets.zero,
                    title: Text('Other text found (${others.length})', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.65))),
                    children: [
                      Align(
                        alignment: Alignment.centerLeft,
                        child: Wrap(spacing: 8, runSpacing: 8, children: [for (final l in others) _Pill(text: l, onTap: () => _use(l))]),
                      ),
                    ],
                  ),
                ),
              ],
              const SizedBox(height: 14),
              Row(children: [
                Expanded(child: ScButton(label: 'Retake', icon: PhosphorIconsRegular.arrowClockwise, kind: ScButtonKind.secondary, expand: true, onTap: () => Navigator.of(context).pop())),
                const SizedBox(width: 10),
                Expanded(child: ScButton(label: 'Use this', icon: PhosphorIconsRegular.check, expand: true, onTap: () => Navigator.of(context).pop(_text.text))),
              ]),
            ],
          ),
        ),
      ),
    );
  }
}

class _Pill extends StatelessWidget {
  const _Pill({required this.text, required this.onTap});
  final String text;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => Material(
        color: Colors.transparent,
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(20),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
            decoration: BoxDecoration(border: Border.all(color: AppColors.divider), borderRadius: BorderRadius.circular(20)),
            child: Text(text, style: const TextStyle(fontSize: 12.5, fontFamily: 'Menlo', fontFamilyFallback: ['monospace'])),
          ),
        ),
      );
}

/// Scan code | Read text.
class _ModeToggle extends StatelessWidget {
  const _ModeToggle({required this.mode, required this.onChanged});
  final _Mode mode;
  final ValueChanged<_Mode> onChanged;

  @override
  Widget build(BuildContext context) {
    Widget segment(_Mode m, IconData icon, String label) {
      final on = m == mode;
      return Expanded(
        child: Material(
          color: on ? AppColors.accent.withValues(alpha: 0.14) : Colors.transparent,
          borderRadius: BorderRadius.circular(AppRadius.md),
          child: InkWell(
            onTap: () => onChanged(m),
            borderRadius: BorderRadius.circular(AppRadius.md),
            child: Container(
              height: 42,
              alignment: Alignment.center,
              decoration: BoxDecoration(borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: on ? AppColors.accent : Colors.transparent)),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Icon(icon, size: 17, color: on ? AppColors.accent : AppColors.textMuted(0.7)),
                const SizedBox(width: 7),
                Text(label, style: TextStyle(fontSize: 13, fontWeight: FontWeight.w500, color: on ? AppColors.accent : AppColors.textMuted(0.7))),
              ]),
            ),
          ),
        ),
      );
    }

    return Container(
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md + 3), border: Border.all(color: AppColors.divider)),
      child: Row(children: [
        segment(_Mode.code, PhosphorIconsRegular.barcode, 'Scan code'),
        const SizedBox(width: 3),
        segment(_Mode.text, PhosphorIconsRegular.textAa, 'Read text'),
      ]),
    );
  }
}

class _RoundButton extends StatelessWidget {
  const _RoundButton({required this.icon, required this.onTap});
  final IconData icon;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => Material(
        color: AppColors.text.withValues(alpha: 0.10),
        borderRadius: BorderRadius.circular(AppRadius.md),
        child: InkWell(onTap: onTap, borderRadius: BorderRadius.circular(AppRadius.md), child: SizedBox(width: 36, height: 36, child: Icon(icon, size: 18))),
      );
}

/// Darkens the camera everywhere except [hole], so the frame reads as "look here".
class _DimAround extends CustomPainter {
  _DimAround(this.hole);
  final Rect hole;

  @override
  void paint(Canvas canvas, Size size) {
    final path = Path.combine(PathOperation.difference, Path()..addRect(Offset.zero & size), Path()..addRRect(RRect.fromRectAndRadius(hole, const Radius.circular(18))));
    canvas.drawPath(path, Paint()..color = AppColors.bg.withValues(alpha: 0.55));
  }

  @override
  bool shouldRepaint(_DimAround old) => old.hole != hole;
}

/// The frame for a barcode: accent corner brackets and a sweeping scan line.
class _Frame extends StatelessWidget {
  const _Frame({required this.line});
  final Animation<double> line;

  @override
  Widget build(BuildContext context) {
    Widget corner({bool top = false, bool left = false}) => Positioned(
          top: top ? -1 : null,
          bottom: top ? null : -1,
          left: left ? -1 : null,
          right: left ? null : -1,
          child: Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(
              border: Border(
                top: top ? const BorderSide(color: AppColors.accent, width: 2) : BorderSide.none,
                bottom: top ? BorderSide.none : const BorderSide(color: AppColors.accent, width: 2),
                left: left ? const BorderSide(color: AppColors.accent, width: 2) : BorderSide.none,
                right: left ? BorderSide.none : const BorderSide(color: AppColors.accent, width: 2),
              ),
              borderRadius: BorderRadius.only(
                topLeft: Radius.circular(top && left ? 18 : 0),
                topRight: Radius.circular(top && !left ? 18 : 0),
                bottomLeft: Radius.circular(!top && left ? 18 : 0),
                bottomRight: Radius.circular(!top && !left ? 18 : 0),
              ),
            ),
          ),
        );
    return IgnorePointer(
      child: LayoutBuilder(builder: (context, c) {
        return Container(
          decoration: BoxDecoration(borderRadius: BorderRadius.circular(18), border: Border.all(color: AppColors.text.withValues(alpha: 0.14))),
          child: Stack(
            clipBehavior: Clip.none,
            children: [
              corner(top: true, left: true),
              corner(top: true),
              corner(left: true),
              corner(),
              AnimatedBuilder(
                animation: line,
                builder: (context, _) => Positioned(
                  left: 14,
                  right: 14,
                  top: 14 + (c.maxHeight - 28) * Curves.easeInOut.transform(line.value),
                  child: Container(height: 2, decoration: const BoxDecoration(gradient: LinearGradient(colors: [Colors.transparent, AppColors.accent, Colors.transparent]))),
                ),
              ),
            ],
          ),
        );
      }),
    );
  }
}

/// The box for printed text: a plain accent outline.
class _Box extends StatelessWidget {
  const _Box();
  @override
  Widget build(BuildContext context) => Container(
        decoration: BoxDecoration(borderRadius: BorderRadius.circular(12), border: Border.all(color: AppColors.accent, width: 2)),
      );
}

/// Shown instead of the camera when it can't run (no camera, or no permission).
class _Unavailable extends StatelessWidget {
  const _Unavailable({required this.denied});
  final bool denied;

  @override
  Widget build(BuildContext context) {
    return Container(
      color: AppColors.bg,
      alignment: Alignment.center,
      padding: const EdgeInsets.fromLTRB(40, 0, 40, 40),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(PhosphorIconsRegular.cameraSlash, size: 34, color: AppColors.textMuted(0.4)),
          const SizedBox(height: 14),
          Text(
            denied ? 'Camera access is off. Turn it on for SmartCare in Settings to scan.' : "The camera isn't available on this device.",
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 12.5, height: 1.5, color: AppColors.textMuted(0.55)),
          ),
        ],
      ),
    );
  }
}
