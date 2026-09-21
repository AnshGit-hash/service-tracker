import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:smart_care_flutter/core/pdf_native.dart';
import 'package:smart_care_flutter/widgets/pdf_viewer_screen.dart';

import 'pdf_fixtures.dart';

/// Runs on a real phone or simulator (`flutter test integration_test/pdf_on_device_test.dart -d <device>`):
/// the phone's own PDF engine (PDFKit / PdfRenderer) drawing real PDFs, and the viewer screen showing one
/// fetched over HTTP.
void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  late Directory dir;
  setUpAll(() => dir = Directory.systemTemp.createTempSync('pdfs'));
  tearDownAll(() => dir.deleteSync(recursive: true));

  String write(String name, List<int> bytes) => (File('${dir.path}/$name')..writeAsBytesSync(bytes)).path;

  Future<({int width, int height, double inkShare, double whiteShare})> look(List<int> png) async {
    final codec = await ui.instantiateImageCodec(Uint8List.fromList(png));
    final image = (await codec.getNextFrame()).image;
    final data = (await image.toByteData())!.buffer.asUint8List();
    var ink = 0, white = 0;
    for (var i = 0; i < data.length; i += 4) {
      final lum = (data[i] + data[i + 1] + data[i + 2]) ~/ 3;
      if (lum < 96) ink++;
      if (lum > 250) white++;
    }
    final pixels = data.length ~/ 4;
    return (width: image.width, height: image.height, inkShare: ink / pixels, whiteShare: white / pixels);
  }

  testWidgets('a two-page PDF: page count, page shapes, and a page drawn on white with text on it', (tester) async {
    final doc = await openPdfFile(write('two.pdf', twoPagePdf()));
    expect(doc.pageSizes.length, 2);
    expect(doc.pageSizes[0].width, closeTo(612, 1));
    expect(doc.pageSizes[0].height, closeTo(792, 1));

    final png = await doc.render(0, width: 900);
    final seen = await look(png);
    expect(seen.width, 900);
    expect(seen.height, closeTo(900 * 792 / 612, 2));
    expect(seen.whiteShare, greaterThan(0.6), reason: 'paper is white, not transparent black');
    expect(seen.inkShare, greaterThan(0.005), reason: 'the text is drawn');

    final second = await look(await doc.render(1, width: 600));
    expect(second.width, 600);
    await doc.close();
  });

  testWidgets('a page turned on its side is reported and drawn the way it is shown', (tester) async {
    final doc = await openPdfFile(write('turned.pdf', turnedPagePdf()));
    expect(doc.pageSizes[0].width, greaterThan(doc.pageSizes[0].height), reason: 'landscape as shown');
    final seen = await look(await doc.render(0, width: 1000));
    expect(seen.width, 1000);
    expect(seen.height, lessThan(1000));
    expect(seen.inkShare, greaterThan(0.003));
    expect(doc.pageSizes[1].height, greaterThan(doc.pageSizes[1].width), reason: 'the next page is untouched');
    await doc.close();
  });

  testWidgets('something that is not a PDF is refused, not a crash', (tester) async {
    final path = write('fake.pdf', 'this is not a pdf, just some text'.codeUnits);
    await expectLater(openPdfFile(path), throwsA(isA<PlatformException>()));
    await expectLater(openPdfFile('${dir.path}/missing.pdf'), throwsA(isA<PlatformException>()));
  });

  testWidgets('the viewer fetches a PDF over HTTP and shows its pages', (tester) async {
    final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => server.close(force: true));
    server.listen((req) {
      if (req.uri.path == '/a.pdf') {
        req.response
          ..headers.contentType = ContentType('application', 'pdf')
          ..add(twoPagePdf());
      } else {
        req.response.statusCode = 404;
      }
      req.response.close();
    });

    await tester.pumpWidget(MaterialApp(theme: ThemeData.dark(), home: PdfViewerScreen(url: 'http://127.0.0.1:${server.port}/a.pdf', title: 'CH-2026-0007')));
    // Fetch, write, open and draw all happen in real time.
    for (var i = 0; i < 40 && find.byType(PdfPageView).evaluate().isEmpty; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    for (var i = 0; i < 10; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    expect(find.text('CH-2026-0007'), findsOneWidget);
    expect(find.text('Page 1 of 2'), findsOneWidget);
    expect(find.byType(Image), findsWidgets, reason: 'the first page has been drawn');

    // A missing file gets a plain message.
    await tester.pumpWidget(MaterialApp(theme: ThemeData.dark(), home: PdfViewerScreen(key: UniqueKey(), url: 'http://127.0.0.1:${server.port}/nope.pdf')));
    for (var i = 0; i < 30 && find.text('This document is no longer available.').evaluate().isEmpty; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    expect(find.text('This document is no longer available.'), findsOneWidget);
  });
}
