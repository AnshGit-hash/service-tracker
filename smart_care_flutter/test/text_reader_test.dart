import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;
import 'package:smart_care_flutter/core/text_reader.dart';

void main() {
  group('the box on the picture', () {
    test('a centred box, widened a little so text touching its edge is not cut', () {
      final b = cropBoxFor(1000, 2000, widthFraction: 0.8, heightFraction: 0.1, padding: 0.1);
      // 0.8 * 1.2 = 0.96 wide, 0.1 * 1.2 = 0.12 tall, centred
      expect(b.width, 960);
      expect(b.height, 240);
      expect(b.x, 20);
      expect(b.y, 880);
    });

    test('it never runs past the picture, even when the box is big or near the edge', () {
      for (final (cx, cy, wf, hf) in [(0.5, 0.5, 1.0, 1.0), (0.05, 0.05, 0.9, 0.9), (0.98, 0.99, 0.5, 0.5), (0.5, 0.0, 0.5, 0.2)]) {
        final b = cropBoxFor(800, 600, widthFraction: wf, heightFraction: hf, centerX: cx, centerY: cy);
        expect(b.x, greaterThanOrEqualTo(0), reason: '$cx,$cy');
        expect(b.y, greaterThanOrEqualTo(0));
        expect(b.x + b.width, lessThanOrEqualTo(800));
        expect(b.y + b.height, lessThanOrEqualTo(600));
        expect(b.width, greaterThan(0));
        expect(b.height, greaterThan(0));
      }
    });

    test('a box with no padding is exactly its fractions', () {
      final b = cropBoxFor(1000, 1000, widthFraction: 0.5, heightFraction: 0.25, padding: 0);
      expect((b.x, b.y, b.width, b.height), (250, 375, 500, 250));
    });
  });

  group('preparing a picture for reading', () {
    late Directory dir;
    setUp(() => dir = Directory.systemTemp.createTempSync('reader_test'));
    tearDown(() => dir.deleteSync(recursive: true));

    String save(img.Image image, String name) {
      final f = File('${dir.path}/$name')..writeAsBytesSync(img.encodeJpg(image, quality: 95));
      return f.path;
    }

    img.Image blank(int w, int h) => img.Image(width: w, height: h)..clear(img.ColorRgb8(255, 255, 255));

    test('cut to the box: the serial number strip is kept, the rest is gone', () async {
      final image = blank(400, 800);
      // the "serial number": a black strip across the middle
      img.fillRect(image, x1: 40, y1: 370, x2: 360, y2: 430, color: img.ColorRgb8(0, 0, 0));
      final out = await prepareForReading(save(image, 'label.jpg'), box: (widthFraction: 0.8, heightFraction: 0.075, centerX: 0.5, centerY: 0.5));
      final cut = img.decodeImage(File(out).readAsBytesSync())!;
      expect(cut.height, lessThan(120), reason: 'only a strip of the picture is left');
      expect(cut.width, greaterThan(380));
      final centre = cut.getPixel(cut.width ~/ 2, cut.height ~/ 2);
      expect(centre.r, lessThan(60), reason: 'the strip is in the middle of what is left');
    });

    test('a picture stored sideways (EXIF) is turned upright first', () async {
      final image = blank(800, 400);
      image.exif.imageIfd.orientation = 6; // a phone held upright stores the sensor's landscape frame like this
      final out = await prepareForReading(save(image, 'sideways.jpg'));
      final upright = img.decodeImage(File(out).readAsBytesSync())!;
      expect((upright.width, upright.height), (400, 800));
    });

    test('a landscape picture with no orientation note is turned a quarter for a portrait preview', () async {
      final out = await prepareForReading(save(blank(800, 400), 'plain.jpg'));
      final upright = img.decodeImage(File(out).readAsBytesSync())!;
      expect((upright.width, upright.height), (400, 800));
    });

    test('a landscape preview is left as it is', () async {
      final out = await prepareForReading(save(blank(800, 400), 'wide.jpg'), portrait: false);
      final same = img.decodeImage(File(out).readAsBytesSync())!;
      expect((same.width, same.height), (800, 400));
    });

    test('a huge picture is scaled down', () async {
      final out = await prepareForReading(save(blank(4000, 2000), 'huge.jpg'), portrait: false, maxSide: 1000);
      final small = img.decodeImage(File(out).readAsBytesSync())!;
      expect((small.width, small.height), (1000, 500));
    });

    test('the original is left alone and the result is a separate file', () async {
      final path = save(blank(400, 800), 'orig.jpg');
      final before = File(path).lengthSync();
      final out = await prepareForReading(path);
      expect(out, isNot(path));
      expect(File(path).lengthSync(), before);
    });

    test('something that is not a picture is reported, not crashed on', () async {
      final f = File('${dir.path}/notes.jpg')..writeAsStringSync('this is not an image');
      expect(prepareForReading(f.path), throwsA(anything));
    });
  });

  group('the text reader channel', () {
    test('lines come back as a list of strings', () async {
      TestWidgetsFlutterBinding.ensureInitialized();
      const channel = MethodChannel('smartcare/text_reader');
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(channel, (call) async {
        expect(call.method, 'recognize');
        expect((call.arguments as Map)['path'], '/tmp/x.jpg');
        return ['ZOEL', 'ZL08FGS2Y2511BAI26961'];
      });
      addTearDown(() => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(channel, null));
      expect(await readTextLines('/tmp/x.jpg'), ['ZOEL', 'ZL08FGS2Y2511BAI26961']);
    });

    test('no text found is an empty list', () async {
      TestWidgetsFlutterBinding.ensureInitialized();
      const channel = MethodChannel('smartcare/text_reader');
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(channel, (call) async => null);
      addTearDown(() => TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger.setMockMethodCallHandler(channel, null));
      expect(await readTextLines('/tmp/x.jpg'), isEmpty);
    });
  });
}
