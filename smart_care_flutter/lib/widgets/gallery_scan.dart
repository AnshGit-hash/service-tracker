import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../core/barcode_pick.dart';
import '../core/serial_ocr.dart';
import '../core/text_reader.dart';
import '../theme/app_theme.dart';
import '../theme/ph_icons.dart';
import 'common.dart';

/// Reading a serial number from a picture already on the phone (a photo of the sticker in the gallery):
/// the barcodes and QR codes in it first and, when they are unclear or missing, the printed text, with every
/// recognised word offered to tap.

/// What the gallery flow needs from the phone. A test swaps these, as there is no gallery, decoder or
/// text reader there.
class GalleryTools {
  const GalleryTools({this.pick = pickPictureFromGallery, this.barcodes = barcodesInPicture, this.prepare = _prepare, this.read = readTextLines});

  /// Lets the user choose a picture; its path, or null if they back out.
  final Future<String?> Function() pick;

  /// Every barcode / QR code found in the picture at that path, as (value, format).
  final Future<List<({String value, String? format})>> Function(String path) barcodes;

  /// Makes the picture ready for text recognition; the path of the new file.
  final Future<String> Function(String path) prepare;

  /// The lines of text found in the picture at that path.
  final Future<List<String>> Function(String path) read;

  static Future<String> _prepare(String path) => prepareForReading(path, portrait: false);
}

Future<String?> pickPictureFromGallery() async => (await ImagePicker().pickImage(source: ImageSource.gallery, requestFullMetadata: false))?.path;

/// The barcode formats found on product labels; the same list the live scanner reads.
const _labelFormats = <BarcodeFormat>[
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

/// Decodes the barcodes in a picture file with the phone's own decoder. An empty list when there are none,
/// or where the platform cannot do this from a file (the iOS Simulator).
Future<List<({String value, String? format})>> barcodesInPicture(String path) async {
  final controller = MobileScannerController(autoStart: false, formats: _labelFormats);
  try {
    final capture = await controller.analyzeImage(path, formats: _labelFormats);
    return [
      for (final b in capture?.barcodes ?? const <Barcode>[])
        if ((b.rawValue ?? b.displayValue ?? '').trim().isNotEmpty) (value: (b.rawValue ?? b.displayValue)!.trim(), format: b.format.name),
    ];
  } on UnsupportedError {
    return const [];
  } on PlatformException {
    return const [];
  } finally {
    await controller.dispose();
  }
}

/// How a sheet ended: a value to use, or a wish to pick another picture / read the text instead.
class GalleryPick {
  const GalleryPick.value(String this.value)
      : again = false,
        readText = false;
  const GalleryPick.again()
      : value = null,
        again = true,
        readText = false;
  const GalleryPick.readText()
      : value = null,
        again = false,
        readText = true;
  final String? value;
  final bool again;
  final bool readText;
}

/// The whole flow: pick a picture, offer its barcodes, else (or on request) its text. Resolves to the serial
/// number chosen, or null if the user backs out. [say] shows a short message (nothing found, no access).
Future<String?> scanFromGallery(BuildContext context, {GalleryTools tools = const GalleryTools(), required void Function(String message) say, required void Function(bool busy) busy}) async {
  while (true) {
    String? picked;
    try {
      picked = await tools.pick();
    } on PlatformException catch (e) {
      say(e.code.contains('denied') ? 'Allow access to your photos to pick a picture.' : (e.message ?? 'The picture could not be opened.'));
      return null;
    }
    if (picked == null || !context.mounted) return null;

    final temp = <String>[picked];
    try {
      busy(true);
      // 1. Barcodes and QR codes, when there are any.
      final found = BarcodeCollector();
      for (final b in await tools.barcodes(picked)) {
        found.add(b.value, format: b.format);
      }
      GalleryPick? answer;
      if (!found.isEmpty && context.mounted) {
        busy(false);
        answer = await _sheet(context, GalleryBarcodeSheet(imagePath: picked, values: found.ranked(), formatOf: found.formatOf));
        if (answer == null) return null;
        if (answer.value != null) return answer.value;
        if (answer.again) continue;
        busy(true);
      }

      // 2. Text: no barcode, or the user said none of them is it.
      String readable = picked;
      try {
        readable = await tools.prepare(picked);
        temp.add(readable);
      } catch (_) {
        // Not a picture the image decoder knows (some phone formats): the phone's own reader may still cope.
      }
      final lines = await tools.read(readable);
      if (!context.mounted) return null;
      busy(false);
      answer = await _sheet(context, RecognisedTextSheet(imagePath: readable, lines: lines));
      if (answer == null) return null;
      if (answer.value != null) return answer.value;
      // pick another
    } on MissingPluginException {
      say("Reading text isn't available on this device. Scan the barcode or type it instead.");
      return null;
    } on PlatformException catch (e) {
      say(e.message ?? 'The picture could not be read. Try another.');
      return null;
    } catch (_) {
      say('The picture could not be read. Try another.');
      return null;
    } finally {
      busy(false);
      for (final p in temp) {
        try {
          File(p).deleteSync();
        } catch (_) {}
      }
    }
  }
}

Future<GalleryPick?> _sheet(BuildContext context, Widget sheet) => showModalBottomSheet<GalleryPick>(
      context: context,
      isScrollControlled: true,
      backgroundColor: AppColors.surface,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(AppRadius.lg))),
      builder: (_) => sheet,
    );

/// The picture, small, and a tap away from being looked at closely.
class _Picture extends StatelessWidget {
  const _Picture(this.path);
  final String path;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: () => showDialog<void>(
        context: context,
        builder: (context) => Dialog.fullscreen(
          backgroundColor: AppColors.bg,
          child: Stack(children: [
            Positioned.fill(child: InteractiveViewer(maxScale: 6, child: Center(child: Image.file(File(path))))),
            SafeArea(child: Padding(padding: const EdgeInsets.all(12), child: IconButton(onPressed: () => Navigator.of(context).pop(), icon: const Icon(PhosphorIconsRegular.x)))),
          ]),
        ),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(AppRadius.md),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxHeight: 130),
          child: Stack(
            alignment: Alignment.bottomRight,
            children: [
              Image.file(File(path), width: double.infinity, fit: BoxFit.cover, errorBuilder: (_, _, _) => const SizedBox(height: 40)),
              Padding(padding: const EdgeInsets.all(6), child: Icon(PhosphorIconsRegular.arrowsOut, size: 16, color: AppColors.text.withValues(alpha: 0.8))),
            ],
          ),
        ),
      ),
    );
  }
}

/// Barcodes were found in the picture: tap the serial number, or say none of them is it.
@visibleForTesting
class GalleryBarcodeSheet extends StatelessWidget {
  const GalleryBarcodeSheet({super.key, required this.imagePath, required this.values, required this.formatOf});
  final String imagePath;
  final List<String> values;
  final String? Function(String value) formatOf;

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      top: false,
      child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.92),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Flexible(
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(20, 18, 20, 8),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(values.length == 1 ? 'Found a barcode' : 'Found ${values.length} barcodes', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w500)),
                    const SizedBox(height: 4),
                    Text(values.length == 1 ? 'Tap it to use it. If it is not the serial number, read the text instead.' : 'Tap the serial number. If none of them is it, read the text instead.', style: TextStyle(fontSize: 12, height: 1.4, color: AppColors.textMuted(0.6))),
                    const SizedBox(height: 12),
                    _Picture(imagePath),
                    const SizedBox(height: 12),
                    for (var i = 0; i < values.length; i++)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 8),
                        child: Material(
                          color: Colors.transparent,
                          child: InkWell(
                            onTap: () => Navigator.of(context).pop(GalleryPick.value(values[i])),
                            borderRadius: BorderRadius.circular(AppRadius.md),
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 11),
                              decoration: BoxDecoration(borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: i == 0 ? AppColors.accent : AppColors.divider)),
                              child: Row(children: [
                                Expanded(
                                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                    Text(values[i], style: const TextStyle(fontSize: 14, fontFamily: 'Menlo', fontFamilyFallback: ['monospace'], letterSpacing: 0.3)),
                                    if ((formatOf(values[i]) ?? '').isNotEmpty) Text(formatOf(values[i])!, style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.5))),
                                  ]),
                                ),
                                if (i == 0 && values.length > 1) const ScTag('Likeliest', small: true),
                              ]),
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
              ),
            ),
            // Always in reach, however much was found above.
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 4, 20, 16),
              child: Column(children: [
                ScButton(label: 'None of these: read the text', icon: PhosphorIconsRegular.textT, kind: ScButtonKind.secondary, expand: true, onTap: () => Navigator.of(context).pop(const GalleryPick.readText())),
                const SizedBox(height: 8),
                ScButton(label: 'Pick another picture', icon: PhosphorIconsRegular.image, kind: ScButtonKind.ghost, expand: true, onTap: () => Navigator.of(context).pop(const GalleryPick.again())),
              ]),
            ),
          ],
        ),
      ),
    );
  }
}

/// The text read off the picture, every word tappable: tap the words that make up the serial number (they are
/// run together in the box, which can also be edited) and press OK.
@visibleForTesting
class RecognisedTextSheet extends StatefulWidget {
  const RecognisedTextSheet({super.key, required this.imagePath, required this.lines});
  final String imagePath;
  final List<String> lines;

  @override
  State<RecognisedTextSheet> createState() => RecognisedTextSheetState();
}

class RecognisedTextSheetState extends State<RecognisedTextSheet> {
  final _text = TextEditingController();

  /// The words tapped, in the order tapped, as (line, word).
  final _picked = <(int, int)>[];
  late final List<List<String>> _words = [for (final l in widget.lines) selectableTokens(l)];
  late final List<String> _likely = serialCandidates(widget.lines);
  bool _setting = false;

  @override
  void initState() {
    super.initState();
    _text.addListener(() {
      // Typing in the box takes over from the words that were tapped.
      if (!_setting && _picked.isNotEmpty) setState(_picked.clear);
    });
    if (_likely.isNotEmpty) _fill(_likely.first);
  }

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  void _fill(String value) {
    _setting = true;
    _text.text = value;
    _text.selection = TextSelection.collapsed(offset: value.length);
    _setting = false;
  }

  void _syncFromPicked() => _fill(joinedSelection(_picked.map((p) => _words[p.$1][p.$2])));

  void _toggle(int line, int word) => setState(() {
        if (!_picked.remove((line, word))) _picked.add((line, word));
        _syncFromPicked();
      });

  void _wholeLine(int line) => setState(() {
        _picked
          ..clear()
          ..addAll([for (var w = 0; w < _words[line].length; w++) (line, w)]);
        _syncFromPicked();
      });

  void _useLikely(String value) => setState(() {
        _picked.clear();
        _fill(value);
      });

  @override
  Widget build(BuildContext context) {
    final hasText = _words.any((w) => w.isNotEmpty);
    final corrected = digitCorrected(_text.text.toUpperCase());
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SafeArea(
        top: false,
        child: ConstrainedBox(
          constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * 0.92),
          child: Column(mainAxisSize: MainAxisSize.min, children: [Flexible(child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(20, 18, 20, 8),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(hasText ? 'Select the serial number' : 'No text could be read', style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w500)),
                const SizedBox(height: 4),
                Text(
                  hasText ? 'Tap the words that make up the serial number, check the box, then press OK.' : 'The picture may be too blurry or dark. Pick another, or type the serial number.',
                  style: TextStyle(fontSize: 12, height: 1.4, color: AppColors.textMuted(0.6)),
                ),
                const SizedBox(height: 12),
                _Picture(widget.imagePath),
                const SizedBox(height: 12),
                TextField(
                  controller: _text,
                  textCapitalization: TextCapitalization.characters,
                  onChanged: (_) => setState(() {}),
                  style: const TextStyle(fontSize: 16, fontFamily: 'Menlo', fontFamilyFallback: ['monospace'], letterSpacing: 0.4),
                  decoration: const InputDecoration(labelText: 'Serial number', isDense: true),
                ),
                if (corrected != _text.text.toUpperCase() && _text.text.trim().isNotEmpty && !_likely.contains(corrected)) ...[
                  const SizedBox(height: 8),
                  Wrap(crossAxisAlignment: WrapCrossAlignment.center, spacing: 8, children: [
                    Text('Did you mean', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.55))),
                    _Chip(text: corrected, onTap: () => _useLikely(corrected)),
                  ]),
                ],
                if (_likely.length > 1 || (_likely.isNotEmpty && _picked.isNotEmpty)) ...[
                  const SizedBox(height: 10),
                  Text('Likely serial numbers', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.55))),
                  const SizedBox(height: 6),
                  Wrap(spacing: 8, runSpacing: 8, children: [for (final c in _likely) _Chip(text: c, onTap: () => _useLikely(c))]),
                ],
                if (hasText) ...[
                  const SizedBox(height: 14),
                  Text('Recognised text', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.55))),
                  const SizedBox(height: 6),
                  for (var l = 0; l < _words.length; l++)
                    if (_words[l].isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(bottom: 8),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Expanded(
                              child: Wrap(spacing: 6, runSpacing: 6, children: [
                                for (var w = 0; w < _words[l].length; w++) _Chip(key: ValueKey('word-$l-$w'), text: _words[l][w], selected: _picked.contains((l, w)), onTap: () => _toggle(l, w)),
                              ]),
                            ),
                            if (_words[l].length > 1)
                              TextButton(
                                key: ValueKey('line-$l'),
                                onPressed: () => _wholeLine(l),
                                style: TextButton.styleFrom(minimumSize: Size.zero, padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6), tapTargetSize: MaterialTapTargetSize.shrinkWrap),
                                child: const Text('Whole line', style: TextStyle(fontSize: 11.5)),
                              ),
                          ],
                        ),
                      ),
                ],
              ],
            ),
          )),
          // Always in reach, however long the recognised text is.
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 4, 20, 16),
            child: Row(children: [
                  Expanded(child: ScButton(label: 'Pick another', icon: PhosphorIconsRegular.image, kind: ScButtonKind.secondary, expand: true, onTap: () => Navigator.of(context).pop(const GalleryPick.again()))),
                  const SizedBox(width: 10),
                  Expanded(child: ScButton(label: 'OK', icon: PhosphorIconsRegular.check, expand: true, onTap: _text.text.trim().isEmpty ? null : () => Navigator.of(context).pop(GalleryPick.value(_text.text.trim())))),
                ]),
          ),
        ]),
      ),
    ),
    );
  }
}

class _Chip extends StatelessWidget {
  const _Chip({super.key, required this.text, required this.onTap, this.selected = false});
  final String text;
  final VoidCallback onTap;
  final bool selected;

  @override
  Widget build(BuildContext context) => Material(
        color: selected ? AppColors.accent800 : Colors.transparent,
        borderRadius: BorderRadius.circular(20),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(20),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
            decoration: BoxDecoration(border: Border.all(color: selected ? AppColors.accent : AppColors.divider), borderRadius: BorderRadius.circular(20)),
            child: Text(text, style: TextStyle(fontSize: 12.5, fontFamily: 'Menlo', fontFamilyFallback: const ['monospace'], color: selected ? AppColors.accent100 : AppColors.text)),
          ),
        ),
      );
}
