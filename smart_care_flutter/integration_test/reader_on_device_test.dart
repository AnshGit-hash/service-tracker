import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:smart_care_flutter/core/barcode_pick.dart';
import 'package:smart_care_flutter/core/serial_ocr.dart';
import 'package:smart_care_flutter/core/text_reader.dart';

import 'label_fixtures.dart';

/// Runs on a real phone or simulator (`flutter test integration_test -d <device>`): the phone's own
/// text recognition and barcode decoder against pictures of stickers. This is what the scanner does
/// after the camera has taken the picture.
void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  /// The barcodes in a picture file, or null where the platform can't do that (the iOS Simulator; a phone can).
  Future<List<Barcode>?> barcodesIn(String path) async {
    final controller = MobileScannerController(autoStart: false);
    try {
      return (await controller.analyzeImage(path))?.barcodes ?? <Barcode>[];
    } on UnsupportedError {
      return null;
    } finally {
      await controller.dispose();
    }
  }

  late Directory dir;
  setUpAll(() => dir = Directory.systemTemp.createTempSync('reader'));
  tearDownAll(() => dir.deleteSync(recursive: true));

  String write(String base64Png, String name) {
    final f = File('${dir.path}/$name')..writeAsBytesSync(base64Decode(base64Png));
    return f.path;
  }

  testWidgets('text: the serial number printed under the barcode is read and ranked first', (tester) async {
    final picture = await prepareForReading(write(singleLabelPng, 'single.png'), portrait: false);
    final lines = await readTextLines(picture);
    // ignore: avoid_print
    print('OCR lines: $lines');
    expect(lines, isNotEmpty);
    final candidates = serialCandidates(lines);
    // ignore: avoid_print
    print('candidates: $candidates');
    expect(candidates, contains(singleLabelSerial));
    expect(candidates.first, singleLabelSerial, reason: 'not the model code or the helpline number');
  });

  testWidgets('text: only what is inside the box is read', (tester) async {
    // The serial number is the strip near the bottom left of the sticker.
    final box = await prepareForReading(write(singleLabelPng, 'single_box.png'), portrait: false, box: (widthFraction: 0.66, heightFraction: 0.09, centerX: 0.35, centerY: 0.82));
    final lines = await readTextLines(box);
    // ignore: avoid_print
    print('OCR lines in the box: $lines');
    final candidates = serialCandidates(lines);
    expect(candidates.first, singleLabelSerial);
    expect(lines.any((l) => l.contains('HELPLINE') || l.contains('Description')), isFalse, reason: 'the rest of the sticker is not in the box');
  });

  testWidgets('barcodes: a sticker with a serial barcode decodes to the serial number', (tester) async {
    final barcodes = await barcodesIn(write(singleLabelPng, 'single_bc.png'));
    if (barcodes == null) return markTestSkipped('this platform cannot decode barcodes from a file');
    final values = [for (final b in barcodes) b.rawValue];
    // ignore: avoid_print
    print('barcodes: $values');
    expect(values, contains(singleLabelSerial));
  });

  testWidgets('barcodes: with four codes on the sticker they are all seen, and the serial number is ranked first', (tester) async {
    final barcodes = await barcodesIn(write(multiLabelPng, 'multi.png'));
    if (barcodes == null) return markTestSkipped('this platform cannot decode barcodes from a file');
    final found = BarcodeCollector();
    for (final b in barcodes) {
      found.add(b.rawValue, format: b.format.name);
    }
    // ignore: avoid_print
    print('barcodes: ${found.ranked()}');
    expect(found.ranked(), containsAll([singleLabelSerial, singleLabelModel, '8901234567890']));
    expect(found.length, greaterThanOrEqualTo(4), reason: 'serial, model, EAN and the QR code');
    expect(found.ranked().first, singleLabelSerial);
  });
}
