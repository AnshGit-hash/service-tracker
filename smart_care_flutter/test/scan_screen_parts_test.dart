import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:smart_care_flutter/theme/app_theme.dart';
import 'package:smart_care_flutter/widgets/scan_screen.dart';

/// The parts of the scanner that don't need a camera: the list shown when a sticker has several
/// barcodes in the frame, and the "is this the serial number?" sheet after reading text.
void main() {
  Future<void> show(WidgetTester tester, Widget child) async {
    tester.view.physicalSize = const Size(1000, 2000);
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(theme: AppTheme.dark, home: Scaffold(body: child)));
    await tester.pump();
  }

  group('several barcodes in the frame', () {
    testWidgets('lists them all, the likeliest first, and says so', (tester) async {
      await show(tester, BarcodeChoices(values: const ['ZL08FGS2Y2511BAI26961', 'ZL-NU208UGFS-AI', '8901234567890'], formatOf: (v) => v == '8901234567890' ? 'EAN-13' : 'Code 128', onPick: (_) {}, onAgain: () {}));
      expect(find.text('3 barcodes in the frame'), findsOneWidget);
      expect(find.text('Tap the serial number.'), findsOneWidget);
      expect(find.text('ZL08FGS2Y2511BAI26961'), findsOneWidget);
      expect(find.text('ZL-NU208UGFS-AI'), findsOneWidget);
      expect(find.text('EAN-13'), findsOneWidget);
      expect(find.text('Likeliest'), findsOneWidget, reason: 'only the first is marked');
      final first = tester.getTopLeft(find.text('ZL08FGS2Y2511BAI26961')).dy;
      expect(first, lessThan(tester.getTopLeft(find.text('ZL-NU208UGFS-AI')).dy));
    });

    testWidgets('tapping a barcode picks exactly that one', (tester) async {
      String? picked;
      await show(tester, BarcodeChoices(values: const ['AAA111', 'BBB222'], formatOf: (_) => null, onPick: (v) => picked = v, onAgain: () {}));
      await tester.tap(find.text('BBB222'));
      expect(picked, 'BBB222');
    });

    testWidgets('Scan again starts over', (tester) async {
      var again = 0;
      await show(tester, BarcodeChoices(values: const ['AAA111', 'BBB222'], formatOf: (_) => null, onPick: (_) {}, onAgain: () => again++));
      await tester.tap(find.text('Scan again'));
      expect(again, 1);
    });
  });

  group('after reading text', () {
    late Directory dir;
    late String picture;
    setUp(() {
      dir = Directory.systemTemp.createTempSync('sheet_test');
      picture = '${dir.path}/box.jpg'; // not a real picture: the sheet must cope
      File(picture).writeAsStringSync('x');
    });
    tearDown(() => dir.deleteSync(recursive: true));

    /// Opens the sheet the way the scanner does.
    Future<void> Function() open(WidgetTester tester, {required List<String> candidates, required List<String> lines, bool whole = false}) {
      tester.view.physicalSize = const Size(1000, 2400);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      return () async {
        await tester.pumpWidget(MaterialApp(
          theme: AppTheme.dark,
          home: Builder(
            builder: (context) => Scaffold(
              body: TextButton(
                onPressed: () => showModalBottomSheet<String>(
                  context: context,
                  isScrollControlled: true,
                  builder: (_) => ReadingSheet(imagePath: picture, candidates: candidates, lines: lines, wholePicture: whole),
                ),
                child: const Text('open'),
              ),
            ),
          ),
        ));
        await tester.tap(find.text('open'));
        await tester.pumpAndSettle();
      };
    }

    testWidgets('the likeliest serial number is filled in, the others are one tap away', (tester) async {
      await open(tester, candidates: ['ZL08FGS2Y2511BAI26961', 'ZL-NU208UGFS-AI'], lines: ['ZOEL', 'Product Model:ZL-NU208UGFS-AI', 'ZL08FGS2Y2511BAI26961'])();
      expect(find.text('Is this the serial number?'), findsOneWidget);
      expect(tester.widget<TextField>(find.byType(TextField)).controller!.text, 'ZL08FGS2Y2511BAI26961');
      expect(find.text('Other likely'), findsOneWidget);

      await tester.tap(find.text('ZL-NU208UGFS-AI'));
      await tester.pump();
      expect(tester.widget<TextField>(find.byType(TextField)).controller!.text, 'ZL-NU208UGFS-AI');
    });

    testWidgets('Use this returns what is in the box, including a fixed-up character', (tester) async {
      String? got;
      tester.view.physicalSize = const Size(1000, 2400);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(MaterialApp(
        theme: AppTheme.dark,
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () async => got = await showModalBottomSheet<String>(context: context, isScrollControlled: true, builder: (_) => ReadingSheet(imagePath: picture, candidates: const ['ZL08FGS2Y2511BAI26961'], lines: const [], wholePicture: false)),
              child: const Text('open'),
            ),
          ),
        ),
      ));
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), 'ZL08FGS2Y2511BA126961'); // I read as l, fixed to 1
      await tester.tap(find.text('Use this'));
      await tester.pumpAndSettle();
      expect(got, 'ZL08FGS2Y2511BA126961');
    });

    testWidgets('Retake closes it with nothing', (tester) async {
      String? got = 'x';
      tester.view.physicalSize = const Size(1000, 2400);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(MaterialApp(
        theme: AppTheme.dark,
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () async => got = await showModalBottomSheet<String>(context: context, isScrollControlled: true, builder: (_) => ReadingSheet(imagePath: picture, candidates: const ['ABC12345XYZ'], lines: const [], wholePicture: false)),
              child: const Text('open'),
            ),
          ),
        ),
      ));
      await tester.tap(find.text('open'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Retake'));
      await tester.pumpAndSettle();
      expect(got, isNull);
    });

    testWidgets('nothing found says so and offers to retake or type', (tester) async {
      await open(tester, candidates: const [], lines: const [])();
      expect(find.text("Couldn't find a serial number"), findsOneWidget);
      expect(tester.widget<TextField>(find.byType(TextField)).controller!.text, isEmpty);
      expect(find.text('Other likely'), findsNothing);
      expect(find.textContaining('Other text found'), findsNothing);
    });

    testWidgets('the rest of the text found can be opened and tapped when the serial is one of those lines', (tester) async {
      await open(tester, candidates: const [], lines: ['Some words', 'XYZ-99'])();
      expect(find.text('Other text found (2)'), findsOneWidget);
      await tester.tap(find.text('Other text found (2)'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('XYZ-99'));
      await tester.pump();
      expect(tester.widget<TextField>(find.byType(TextField)).controller!.text, 'XYZ-99');
    });

    testWidgets('when it came from the whole picture the user is told to check it', (tester) async {
      await open(tester, candidates: ['ABC12345XYZ'], lines: const [], whole: true)();
      expect(find.textContaining('whole picture'), findsOneWidget);
    });
  });
}
