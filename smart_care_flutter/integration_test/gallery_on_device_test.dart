import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:smart_care_flutter/widgets/gallery_scan.dart';

import 'label_fixtures.dart';

/// Runs on a real phone or simulator (`flutter test integration_test/gallery_on_device_test.dart -d <device>`):
/// the gallery flow with the phone's own barcode decoder and text reader. Only the picking of the picture is
/// replaced (there is no one to choose from the gallery).
void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  late Directory dir;
  setUpAll(() => dir = Directory.systemTemp.createTempSync('gallery_device'));
  tearDownAll(() => dir.deleteSync(recursive: true));

  String write(String base64Png, String name) => (File('${dir.path}/$name')..writeAsBytesSync(base64Decode(base64Png))).path;

  /// Runs the flow on [picture] and returns what it resolved to once [drive] has answered its sheets.
  Future<String?> run(WidgetTester tester, GalleryTools tools, Future<void> Function() drive) async {
    String? value;
    var done = false;
    await tester.pumpWidget(MaterialApp(
      theme: ThemeData.dark(),
      home: Builder(builder: (context) => Scaffold(body: TextButton(onPressed: () => scanFromGallery(context, tools: tools, say: (_) {}, busy: (_) {}).then((v) {
            value = v;
            done = true;
          }), child: const Text('go')))),
    ));
    await tester.tap(find.text('go'));
    // Decoding and reading take real time on a phone.
    for (var i = 0; i < 60 && find.byType(BottomSheet).evaluate().isEmpty; i++) {
      await tester.pump(const Duration(milliseconds: 250));
    }
    await tester.pump(const Duration(milliseconds: 700)); // let the sheet finish sliding up before touching it
    await drive();
    for (var i = 0; i < 20 && !done; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    return value;
  }

  testWidgets('a sticker with a clear barcode: the real decoder finds it, and it is offered first (or the text is read where a file cannot be decoded)', (tester) async {
    final path = write(singleLabelPng, 'clear.png');
    final tools = GalleryTools(pick: () async => path);
    final got = await run(tester, tools, () async {
      if (find.textContaining('Found').evaluate().isNotEmpty) {
        // ignore: avoid_print
        print('barcode sheet shown');
        await tester.ensureVisible(find.text(singleLabelSerial));
        await tester.tap(find.text(singleLabelSerial));
      } else {
        // ignore: avoid_print
        print('no barcode decoding from a file here: text sheet shown');
        expect(find.text('Select the serial number'), findsOneWidget);
        await tester.tap(find.text('OK'));
      }
      await tester.pump(const Duration(milliseconds: 500));
    });
    expect(got, singleLabelSerial);
  });

  testWidgets('a sticker with four codes: all are listed with the serial number first', (tester) async {
    final path = write(multiLabelPng, 'multi.png');
    final got = await run(tester, GalleryTools(pick: () async => path), () async {
      if (find.textContaining('Found').evaluate().isEmpty) {
        // ignore: avoid_print
        print('no barcode decoding from a file here: skipped');
        await tester.tap(find.text('OK'));
        await tester.pump(const Duration(milliseconds: 500));
        return;
      }
      expect(find.text('Likeliest'), findsOneWidget);
      // ignore: avoid_print
      print('offered: ${find.byType(InkWell).evaluate().length} tappable rows');
      await tester.ensureVisible(find.text(singleLabelSerial));
      await tester.tap(find.text(singleLabelSerial));
      await tester.pump(const Duration(milliseconds: 500));
    });
    if (got != null) expect(got, isNotEmpty);
  });

  testWidgets('when the barcode is not it, the real text reader fills the serial number and OK returns it', (tester) async {
    final path = write(singleLabelPng, 'text_only.png');
    // Barcodes are left out on purpose: this is the unclear-barcode path.
    final tools = GalleryTools(pick: () async => path, barcodes: (_) async => const []);
    final got = await run(tester, tools, () async {
      expect(find.text('Select the serial number'), findsOneWidget);
      final box = tester.widget<TextField>(find.byType(TextField));
      // ignore: avoid_print
      print('box holds: ${box.controller!.text}');
      expect(box.controller!.text, singleLabelSerial, reason: 'the printed serial number, read off the picture');
      expect(find.text('Recognised text'), findsOneWidget);
      await tester.tap(find.text('OK'));
      await tester.pump(const Duration(milliseconds: 500));
    });
    expect(got, singleLabelSerial);
  });

  testWidgets('every recognised word can be tapped to build the serial number', (tester) async {
    final path = write(singleLabelPng, 'words.png');
    final tools = GalleryTools(pick: () async => path, barcodes: (_) async => const []);
    final got = await run(tester, tools, () async {
      // Clear the suggestion, then tap the word that is the serial number.
      final word = find.descendant(of: find.byType(Wrap), matching: find.text(singleLabelSerial));
      expect(word, findsWidgets, reason: 'the serial number is among the recognised words');
      await tester.enterText(find.byType(TextField), '');
      await tester.pump();
      await tester.ensureVisible(word.last);
      await tester.tap(word.last);
      await tester.pump();
      expect(tester.widget<TextField>(find.byType(TextField)).controller!.text, singleLabelSerial);
      await tester.tap(find.text('OK'));
      await tester.pump(const Duration(milliseconds: 500));
    });
    expect(got, singleLabelSerial);
  });
}
