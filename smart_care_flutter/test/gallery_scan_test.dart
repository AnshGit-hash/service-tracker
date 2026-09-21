import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:smart_care_flutter/core/serial_ocr.dart';
import 'package:smart_care_flutter/theme/app_theme.dart';
import 'package:smart_care_flutter/widgets/common.dart';
import 'package:smart_care_flutter/widgets/gallery_scan.dart';
import 'package:smart_care_flutter/widgets/scan_screen.dart';

final _png = base64Decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==');

void main() {
  group('the words of a recognised line', () {
    test('split where a label ends, with edge punctuation trimmed', () {
      expect(selectableTokens('S/N:ZL08FGS2Y2511BAI26961'), ['S/N', 'ZL08FGS2Y2511BAI26961']);
      expect(selectableTokens('Model:ZL-NU208UGFS-AI'), ['Model', 'ZL-NU208UGFS-AI']);
      expect(selectableTokens('  ZL04  UN2Y   2607 '), ['ZL04', 'UN2Y', '2607']);
      expect(selectableTokens('Helpline: +91-9598640 640'), ['Helpline', '91-9598640', '640']);
    });
    test('a pipe inside a serial is the capital I OCR drew as a bar', () {
      expect(selectableTokens('ZL08FGS2Y2511BA|26961'), ['ZL08FGS2Y2511BAI26961']);
    });
    test('nothing recognised is no words', () {
      expect(selectableTokens('   '), isEmpty);
      expect(selectableTokens('---'), isEmpty);
    });
    test('chosen words run together, upper-case', () {
      expect(joinedSelection(['ZL04', 'un2y', '2607']), 'ZL04UN2Y2607');
      expect(joinedSelection(const []), '');
    });
  });

  group('the flow', () {
    late Directory dir;
    setUp(() => dir = Directory.systemTemp.createTempSync('gallery'));
    tearDown(() => dir.deleteSync(recursive: true));

    String picture(String name) => (File('${dir.path}/$name')..writeAsBytesSync(_png)).path;

    final said = <String>[];
    final busy = <bool>[];
    final calls = <String>[];

    /// Fake tools: [pictures] are what the gallery hands out in turn; [found] the barcodes, [lines] the text.
    GalleryTools tools({required List<String?> pictures, List<({String value, String? format})> found = const [], List<String> lines = const [], Object? readError, bool prepareFails = false}) {
      final queue = [...pictures];
      return GalleryTools(
        pick: () async {
          calls.add('pick');
          return queue.isEmpty ? null : queue.removeAt(0);
        },
        barcodes: (path) async {
          calls.add('barcodes');
          return found;
        },
        prepare: (path) async {
          calls.add('prepare');
          if (prepareFails) throw const FormatException('not a picture the decoder knows');
          return (File('$path.prepared.jpg')..writeAsBytesSync(_png)).path;
        },
        read: (path) async {
          calls.add('read:${path.endsWith('.prepared.jpg') ? 'prepared' : 'original'}');
          if (readError != null) throw readError;
          return lines;
        },
      );
    }

    /// Opens the flow from a button and reports what it resolved to.
    Future<({Future<String?> Function() result})> start(WidgetTester tester, GalleryTools t) async {
      said.clear();
      busy.clear();
      calls.clear();
      tester.view.physicalSize = const Size(1000, 3000);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      String? value;
      var done = false;
      await tester.pumpWidget(MaterialApp(
        theme: ThemeData.dark(),
        home: Builder(builder: (context) => Scaffold(body: TextButton(onPressed: () => scanFromGallery(context, tools: t, say: said.add, busy: busy.add).then((v) {
              value = v;
              done = true;
            }), child: const Text('go')))),
      ));
      await tester.tap(find.text('go'));
      await tester.pumpAndSettle();
      return (result: () async {
        await tester.pumpAndSettle();
        return done ? value : 'NOT-DONE';
      });
    }

    testWidgets('no picture chosen: nothing else happens', (tester) async {
      final r = await start(tester, tools(pictures: [null]));
      expect(await r.result(), isNull);
      expect(calls, ['pick']);
    });

    testWidgets('barcodes found: they are listed, likeliest first, and tapping one is the answer', (tester) async {
      final r = await start(tester, tools(pictures: [picture('a.jpg')], found: [(value: '8901234567890', format: 'EAN-13'), (value: 'ZL08FGS2Y2511BAI26961', format: 'Code 128')]));
      expect(find.text('Found 2 barcodes'), findsOneWidget);
      expect(find.text('Likeliest'), findsOneWidget);
      // The serial number reads as a serial number, so it is the one offered first.
      final top = tester.getTopLeft(find.text('ZL08FGS2Y2511BAI26961')).dy;
      expect(top, lessThan(tester.getTopLeft(find.text('8901234567890')).dy));
      await tester.tap(find.text('ZL08FGS2Y2511BAI26961'));
      expect(await r.result(), 'ZL08FGS2Y2511BAI26961');
      expect(calls, ['pick', 'barcodes'], reason: 'the text is not read when a barcode was chosen');
    });

    testWidgets('a single barcode still asks, since it may not be the serial number', (tester) async {
      final r = await start(tester, tools(pictures: [picture('a.jpg')], found: [(value: 'MODEL-1', format: 'Code 128')]));
      expect(find.text('Found a barcode'), findsOneWidget);
      expect(find.text('Likeliest'), findsNothing);
      await tester.tap(find.text('MODEL-1'));
      expect(await r.result(), 'MODEL-1');
    });

    testWidgets('none of the barcodes is it: the text is read instead', (tester) async {
      final r = await start(tester, tools(pictures: [picture('a.jpg')], found: [(value: 'MODEL-1', format: 'Code 128')], lines: ['Model:MODEL-1', 'ZL08FGS2Y2511BAI26961']));
      await tester.tap(find.text('None of these: read the text'));
      await tester.pumpAndSettle();
      expect(find.text('Select the serial number'), findsOneWidget);
      expect(calls, containsAllInOrder(['pick', 'barcodes', 'prepare', 'read:prepared']));
      await tester.tap(find.text('OK'));
      expect(await r.result(), 'ZL08FGS2Y2511BAI26961', reason: 'the likeliest serial number is already in the box');
    });

    testWidgets('no barcode: the text is read straight away', (tester) async {
      final r = await start(tester, tools(pictures: [picture('a.jpg')], lines: ['ZOEL', 'Helpline: +91-9598640 640', 'ZL08FGS2Y2511BAI26961']));
      expect(find.text('Select the serial number'), findsOneWidget);
      expect(find.text('Recognised text'), findsOneWidget);
      expect(tester.widget<TextField>(find.byType(TextField)).controller!.text, 'ZL08FGS2Y2511BAI26961');
      await tester.tap(find.text('OK'));
      expect(await r.result(), 'ZL08FGS2Y2511BAI26961');
    });

    testWidgets('tapping words builds the serial number, run together, in the order tapped', (tester) async {
      final r = await start(tester, tools(pictures: [picture('a.jpg')], lines: ['S/N ZL04 UN2Y 2607', 'Made in India']));
      TextField box() => tester.widget<TextField>(find.byType(TextField));
      await tester.tap(find.byKey(const ValueKey('word-0-1')));
      await tester.pump();
      expect(box().controller!.text, 'ZL04');
      await tester.tap(find.byKey(const ValueKey('word-0-2')));
      await tester.tap(find.byKey(const ValueKey('word-0-3')));
      await tester.pump();
      expect(box().controller!.text, 'ZL04UN2Y2607');
      await tester.tap(find.byKey(const ValueKey('word-0-2'))); // tapping again takes it out
      await tester.pump();
      expect(box().controller!.text, 'ZL042607');
      await tester.tap(find.text('OK'));
      expect(await r.result(), 'ZL042607');
    });

    testWidgets('Whole line takes every word of that line', (tester) async {
      await start(tester, tools(pictures: [picture('a.jpg')], lines: ['Serial ZL04 UN2Y 2607', 'Other line here']));
      await tester.tap(find.byKey(const ValueKey('line-0')));
      await tester.pump();
      expect(tester.widget<TextField>(find.byType(TextField)).controller!.text, 'SERIALZL04UN2Y2607');
    });

    testWidgets('typing in the box takes over from the tapped words', (tester) async {
      final r = await start(tester, tools(pictures: [picture('a.jpg')], lines: ['S/N ZL04 UN2Y']));
      await tester.tap(find.byKey(const ValueKey('word-0-1')));
      await tester.pump();
      await tester.enterText(find.byType(TextField), 'ZL04-FIXED');
      await tester.pump();
      await tester.tap(find.byKey(const ValueKey('word-0-2'))); // starts a new choice, not an addition to the typed text
      await tester.pump();
      expect(tester.widget<TextField>(find.byType(TextField)).controller!.text, 'UN2Y');
      await tester.enterText(find.byType(TextField), 'ZL04-FIXED');
      await tester.tap(find.text('OK'));
      expect(await r.result(), 'ZL04-FIXED');
    });

    testWidgets('a letter that is probably a digit is offered as a correction', (tester) async {
      final r = await start(tester, tools(pictures: [picture('a.jpg')], lines: ['ref ZLO8 FGS2Y2511']));
      await tester.tap(find.byKey(const ValueKey('word-0-1')));
      await tester.tap(find.byKey(const ValueKey('word-0-2')));
      await tester.pump();
      expect(find.text('Did you mean'), findsOneWidget);
      await tester.tap(find.text('ZL08FGS2Y2511'));
      await tester.pump();
      expect(tester.widget<TextField>(find.byType(TextField)).controller!.text, 'ZL08FGS2Y2511');
      await tester.tap(find.text('OK'));
      expect(await r.result(), 'ZL08FGS2Y2511');
    });

    testWidgets('no text: says so, OK is off, and another picture can be picked', (tester) async {
      final r = await start(tester, tools(pictures: [picture('a.jpg'), null], lines: []));
      expect(find.text('No text could be read'), findsOneWidget);
      expect(tester.widget<ScButton>(find.widgetWithText(ScButton, 'OK')).onTap, isNull);
      await tester.tap(find.text('Pick another'));
      expect(await r.result(), isNull, reason: 'the second pick was cancelled');
      expect(calls.where((c) => c == 'pick'), hasLength(2));
    });

    testWidgets('Pick another from the barcode list goes back to the gallery', (tester) async {
      final r = await start(tester, tools(pictures: [picture('a.jpg'), picture('b.jpg')], found: [(value: 'X1', format: null)]));
      await tester.tap(find.text('Pick another picture'));
      await tester.pumpAndSettle();
      expect(find.text('Found a barcode'), findsOneWidget, reason: 'the second picture is looked at afresh');
      await tester.tap(find.text('X1'));
      expect(await r.result(), 'X1');
      expect(calls.where((c) => c == 'pick'), hasLength(2));
    });

    testWidgets('closing a sheet without choosing ends it with nothing', (tester) async {
      final r = await start(tester, tools(pictures: [picture('a.jpg')], lines: ['ZL08FGS2Y2511BAI26961']));
      await tester.tapAt(const Offset(20, 40)); // outside the sheet
      expect(await r.result(), isNull);
    });

    testWidgets('a picture the image decoder cannot open is still read by the phone\'s own reader', (tester) async {
      final r = await start(tester, tools(pictures: [picture('a.heic')], lines: ['ZL08FGS2Y2511BAI26961'], prepareFails: true));
      expect(calls, contains('read:original'));
      await tester.tap(find.text('OK'));
      expect(await r.result(), 'ZL08FGS2Y2511BAI26961');
    });

    testWidgets('no text reader on this device says so', (tester) async {
      final r = await start(tester, tools(pictures: [picture('a.jpg')], lines: [], readError: MissingPluginException()));
      expect(await r.result(), isNull);
      expect(said.single, contains('isn\'t available on this device'));
    });

    testWidgets('a picture that cannot be read says so', (tester) async {
      final r = await start(tester, tools(pictures: [picture('a.jpg')], lines: [], readError: PlatformException(code: 'recognize_failed', message: 'The picture could not be opened.')));
      expect(await r.result(), isNull);
      expect(said.single, 'The picture could not be opened.');
    });

    testWidgets('no access to photos says what to do', (tester) async {
      final r = await start(tester, GalleryTools(pick: () async => throw PlatformException(code: 'photo_access_denied'), barcodes: (_) async => [], read: (_) async => []));
      expect(await r.result(), isNull);
      expect(said.single, 'Allow access to your photos to pick a picture.');
    });

    testWidgets('the busy indicator goes on while reading and always ends off', (tester) async {
      final r = await start(tester, tools(pictures: [picture('a.jpg')], lines: ['ZL08FGS2Y2511BAI26961']));
      await tester.tap(find.text('OK'));
      await r.result();
      expect(busy.first, isTrue);
      expect(busy.last, isFalse);
    });

    testWidgets('the pictures made along the way are deleted, and so is the one picked', (tester) async {
      final original = picture('a.jpg');
      final r = await start(tester, tools(pictures: [original], lines: ['ZL08FGS2Y2511BAI26961']));
      expect(File('$original.prepared.jpg').existsSync(), isTrue, reason: 'in use while the sheet is open');
      await tester.tap(find.text('OK'));
      await r.result();
      expect(File('$original.prepared.jpg').existsSync(), isFalse);
      expect(File(original).existsSync(), isFalse);
    });
  });

  group('on the scan screen', () {
    testWidgets('From gallery is offered next to typing it, and its answer is what the screen returns', (tester) async {
      tester.view.physicalSize = const Size(1000, 2400);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      final dir = Directory.systemTemp.createTempSync('gallery');
      addTearDown(() => dir.deleteSync(recursive: true));
      final file = (File('${dir.path}/s.jpg')..writeAsBytesSync(_png)).path;
      String? result;
      await tester.pumpWidget(MaterialApp(
        theme: AppTheme.dark,
        home: Builder(builder: (context) => Scaffold(body: TextButton(onPressed: () async => result = await Navigator.of(context).push<String>(MaterialPageRoute(builder: (_) => ScanScreen(title: 'Scan a serial number', hint: 'hint', gallery: GalleryTools(pick: () async => file, barcodes: (_) async => [(value: 'ZL08FGS2Y2511BAI26961', format: 'Code 128')], read: (_) async => [])))), child: const Text('open')))),
      ));
      await tester.tap(find.text('open'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 600)); // the camera view animates for ever: no pumpAndSettle here
      expect(find.text('From gallery'), findsOneWidget);
      expect(find.text('Type it'), findsOneWidget);
      await tester.tap(find.text('From gallery'));
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 200));
      }
      expect(find.text('Found a barcode'), findsOneWidget);
      await tester.tap(find.text('ZL08FGS2Y2511BAI26961'));
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 200));
      }
      expect(result, 'ZL08FGS2Y2511BAI26961');
    });
  });
}
