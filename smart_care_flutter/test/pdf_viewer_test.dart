import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/offline_queue.dart';
import 'package:smart_care_flutter/core/pdf_native.dart';
import 'package:smart_care_flutter/core/session.dart';
import 'package:smart_care_flutter/dashboard/firm/firm_data.dart';
import 'package:smart_care_flutter/dashboard/firm/tabs/stock_tab.dart';
import 'package:smart_care_flutter/theme/app_theme.dart';
import 'package:smart_care_flutter/theme/ph_icons.dart';
import 'package:smart_care_flutter/widgets/pdf_viewer_screen.dart';

/// A one-pixel PNG: a stand-in for a drawn page.
final _png = base64Decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==');

class _FakePdf implements PdfDocumentHandle {
  _FakePdf(int pages, {this.failDrawing = false}) : pageSizes = List.filled(pages, const Size(595, 842));
  @override
  final List<Size> pageSizes;
  final bool failDrawing;
  final drawn = <int>[];
  var closed = false;

  @override
  Future<Uint8List> render(int index, {required int width}) async {
    drawn.add(index);
    if (failDrawing) throw StateError('cannot draw');
    return Uint8List.fromList(_png);
  }

  @override
  Future<void> close() async => closed = true;
}

void main() {
  group('telling a PDF link from another', () {
    test('by the file name, ignoring the query', () {
      expect(isPdfUrl('https://storage.smarttcare.com/smart-care/slips/2026-BA3256.pdf'), isTrue);
      expect(isPdfUrl('https://x.test/a/b.PDF?X-Amz-Signature=abc'), isTrue);
      expect(isPdfUrl('https://x.test/photo.jpg'), isFalse);
      expect(isPdfUrl('https://x.test/download?file=a.pdf'), isFalse);
      expect(isPdfUrl(''), isFalse);
      expect(isPdfUrl(null), isFalse);
    });

    test('by what the file starts with', () {
      expect(looksLikePdf(utf8.encode('%PDF-1.7\n1 0 obj')), isTrue);
      expect(looksLikePdf(utf8.encode('<html><body>Not found</body></html>')), isFalse);
      expect(looksLikePdf(<int>[]), isFalse);
    });
  });

  group('the PDF viewer', () {
    const url = 'https://storage.smarttcare.com/smart-care/transport-challans/CH-1.pdf';
    final pdfBytes = utf8.encode('%PDF-1.4\n%fake');

    // A plain theme: the app's own loads its fonts over the network, which real-time tests must not do.

    /// Real time for the download and the file write, which the fake clock of a widget test does not run.
    Future<_FakePdf?> show(WidgetTester tester, http.Response Function(http.Request) reply, {int pages = 3, bool failDrawing = false}) async {
      tester.view.physicalSize = const Size(1000, 1800);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      _FakePdf? doc;
      await tester.runAsync(() => http.runWithClient(() async {
            await tester.pumpWidget(MaterialApp(
              theme: ThemeData.dark(),
              home: PdfViewerScreen(
                url: url,
                title: 'CH-1',
                openPdf: (path) async => doc = _FakePdf(pages, failDrawing: failDrawing),
              ),
            ));
            await Future<void>.delayed(const Duration(milliseconds: 250));
          }, () => MockClient((req) async => reply(req))));
      await tester.pump();
      return doc;
    }

    testWidgets('fetches the PDF and shows its first page, headed by the title', (tester) async {
      final requested = <Uri>[];
      final doc = await show(tester, (req) {
        requested.add(req.url);
        return http.Response.bytes(pdfBytes, 200);
      });
      expect(requested.single.toString(), url);
      expect(find.text('CH-1'), findsOneWidget);
      expect(find.text('Page 1 of 3'), findsOneWidget);
      expect(find.byType(PdfPageView), findsWidgets);
      expect(doc!.drawn, contains(0));
    });

    testWidgets('a one-page PDF just says so', (tester) async {
      await show(tester, (_) => http.Response.bytes(pdfBytes, 200), pages: 1);
      expect(find.text('1 page'), findsOneWidget);
    });

    testWidgets('has a back button, so the user is never stranded in the PDF', (tester) async {
      await tester.runAsync(() => http.runWithClient(() async {
            tester.view.physicalSize = const Size(1000, 1800);
            tester.view.devicePixelRatio = 2;
            await tester.pumpWidget(MaterialApp(
              theme: ThemeData.dark(),
              home: Builder(builder: (context) => Scaffold(body: TextButton(onPressed: () => openDocument(context, url, title: 'CH-1'), child: const Text('open')))),
            ));
            await tester.tap(find.text('open'));
            await tester.pump();
            await tester.pump(const Duration(milliseconds: 400));
          }, () => MockClient((req) async => http.Response('nope', 404))));
      addTearDown(tester.view.reset);
      expect(find.byType(PdfViewerScreen), findsOneWidget);
      await tester.tap(find.byIcon(PhosphorIconsRegular.arrowLeft));
      await tester.pumpAndSettle();
      expect(find.byType(PdfViewerScreen), findsNothing);
    });

    testWidgets('a missing document says so, and can be tried again', (tester) async {
      var calls = 0;
      await show(tester, (_) {
        calls++;
        return http.Response('gone', 404);
      });
      expect(find.text('This document is no longer available.'), findsOneWidget);
      expect(find.text('Try again'), findsOneWidget);
      expect(find.text('Open outside the app'), findsOneWidget);
      expect(calls, 1);
    });

    testWidgets('a server error page is not mistaken for a PDF', (tester) async {
      await show(tester, (_) => http.Response('<html>Bad gateway</html>', 200));
      expect(find.text('This is not a PDF file.'), findsOneWidget);
    });

    testWidgets('no connection reads as plain language', (tester) async {
      await tester.runAsync(() => http.runWithClient(() async {
            tester.view.physicalSize = const Size(1000, 1800);
            tester.view.devicePixelRatio = 2;
            await tester.pumpWidget(MaterialApp(theme: ThemeData.dark(), home: const PdfViewerScreen(url: url)));
            await Future<void>.delayed(const Duration(milliseconds: 250));
          }, () => MockClient((req) async => throw http.ClientException('Failed host lookup'))));
      addTearDown(tester.view.reset);
      await tester.pump();
      expect(find.textContaining('No connection'), findsOneWidget);
    });

    testWidgets('a page that cannot be drawn shows a warning, not an endless spinner', (tester) async {
      await show(tester, (_) => http.Response.bytes(pdfBytes, 200), failDrawing: true);
      await tester.pump();
      expect(find.byIcon(PhosphorIconsRegular.warningCircle), findsWidgets);
    });

    testWidgets('leaving the viewer lets the phone free the PDF', (tester) async {
      final doc = await show(tester, (_) => http.Response.bytes(pdfBytes, 200));
      await tester.pumpWidget(const SizedBox());
      expect(doc!.closed, isTrue);
    });

    testWidgets('a double tap zooms a page in and a second one back out; zoomed pages lock the list', (tester) async {
      await show(tester, (_) => http.Response.bytes(pdfBytes, 200));
      ListView list() => tester.widget<ListView>(find.byType(ListView));
      expect(list().physics, isA<ClampingScrollPhysics>());

      final page = find.byKey(const ValueKey('pdf-page-0'));
      await tester.tap(page);
      await tester.pump(const Duration(milliseconds: 40));
      await tester.tap(page);
      await tester.pump();
      expect(list().physics, isA<NeverScrollableScrollPhysics>(), reason: 'while zoomed in, dragging moves the page, not the list');

      await tester.tap(page);
      await tester.pump(const Duration(milliseconds: 40));
      await tester.tap(page);
      await tester.pump();
      expect(list().physics, isA<ClampingScrollPhysics>());
      await tester.pump(const Duration(seconds: 1)); // let the double-tap recogniser's timer run out
    });
  });

  group('Stock', () {
    Future<void> withApi(Future<void> Function() body) => http.runWithClient(body, () => MockClient((req) async {
          final json = req.url.path == '/api/stock' ? {'inStockItems': [], 'sentForServiceItems': []} : <dynamic>[];
          return http.Response(jsonEncode(json), 200, headers: {'content-type': 'application/json'});
        }));

    Future<void> pumpApp(WidgetTester tester, Widget home) async {
      SharedPreferences.setMockInitialValues({});
      tester.view.physicalSize = const Size(1000, 2000);
      tester.view.devicePixelRatio = 2;
      addTearDown(tester.view.reset);
      final session = AppSession()
        ..api.token = 't'
        ..user = UserSession(id: 'u1', name: 'Admin', role: 'firmAdmin');
      await session.queue.load('u1');
      final d = FirmData(session, employeeMode: false)..loading = false;
      await tester.pumpWidget(
        MultiProvider(
          providers: [
            ChangeNotifierProvider<AppSession>.value(value: session),
            ChangeNotifierProvider<OfflineQueue>.value(value: session.queue),
            ChangeNotifierProvider<FirmData>.value(value: d),
          ],
          child: MaterialApp(theme: AppTheme.dark, home: home),
        ),
      );
      await tester.pump();
    }

    testWidgets('opened from the dashboard it has a back button that goes back', (tester) => withApi(() async {
          await pumpApp(tester, Builder(builder: (context) => Scaffold(body: TextButton(onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const StockTab())), child: const Text('open stock')))));
          await tester.tap(find.text('open stock'));
          await tester.pumpAndSettle();
          expect(find.text('Stock'), findsOneWidget);
          expect(find.byIcon(PhosphorIconsRegular.arrowLeft), findsOneWidget);
          await tester.tap(find.byIcon(PhosphorIconsRegular.arrowLeft));
          await tester.pumpAndSettle();
          expect(find.byType(StockTab), findsNothing);
        }));

    testWidgets('as a bottom tab, where there is nothing to go back to, it has none', (tester) => withApi(() async {
          await pumpApp(tester, const StockTab());
          expect(find.text('Stock'), findsOneWidget);
          expect(find.byIcon(PhosphorIconsRegular.arrowLeft), findsNothing);
        }));
  });
}
