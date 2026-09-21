import 'dart:io';
import 'dart:isolate';

import 'package:flutter/services.dart';
import 'package:image/image.dart' as img;

/// Reading text off a photo, on the phone: Apple Vision on iOS, Google ML Kit on Android. Nothing is
/// uploaded. The native side is `smartcare/text_reader` (see AppDelegate.swift and MainActivity.kt).
const _channel = MethodChannel('smartcare/text_reader');

/// The lines of text found in the image file at [path], top to bottom.
/// Throws a [PlatformException] if the picture can't be read, or [MissingPluginException] where the
/// platform has no reader (a test, or the web).
Future<List<String>> readTextLines(String path) async {
  final lines = await _channel.invokeListMethod<String>('recognize', {'path': path});
  return lines ?? const [];
}

/// Where the box is in a picture, in pixels.
typedef CropBox = ({int x, int y, int width, int height});

/// The part of an [imageWidth] x [imageHeight] picture covered by an on-screen box that is
/// [widthFraction] x [heightFraction] of the preview and centred at ([centerX], [centerY]) (also
/// fractions), widened by [padding] on every side so a serial number touching the edge of the box is
/// not cut in half. Always inside the picture.
CropBox cropBoxFor(int imageWidth, int imageHeight, {required double widthFraction, required double heightFraction, double centerX = 0.5, double centerY = 0.5, double padding = 0.12}) {
  final w = (widthFraction * (1 + 2 * padding)).clamp(0.05, 1.0);
  final h = (heightFraction * (1 + 2 * padding)).clamp(0.05, 1.0);
  final left = (centerX - w / 2).clamp(0.0, 1.0 - w);
  final top = (centerY - h / 2).clamp(0.0, 1.0 - h);
  final x = (left * imageWidth).round();
  final y = (top * imageHeight).round();
  return (
    x: x,
    y: y,
    width: (w * imageWidth).round().clamp(1, imageWidth - x),
    height: (h * imageHeight).round().clamp(1, imageHeight - y),
  );
}

/// Makes a picture ready for reading: turned the right way up (a phone stores the sensor's
/// orientation in the file rather than rotating the pixels), scaled down if huge, and, when [box] is
/// given, cut to that box. Writes a new JPEG next to [path] and returns its path.
///
/// [portrait]: the camera preview was shown upright on a phone held upright, so a picture that comes
/// out landscape is turned a quarter to match.
Future<String> prepareForReading(String path, {({double widthFraction, double heightFraction, double centerX, double centerY})? box, bool portrait = true, int maxSide = 2000}) {
  return Isolate.run(() {
    final decoded = img.decodeImage(File(path).readAsBytesSync());
    if (decoded == null) throw const FormatException('The picture could not be read.');
    var image = img.bakeOrientation(decoded);
    if (portrait && image.width > image.height) image = img.copyRotate(image, angle: 90);

    if (box != null) {
      final c = cropBoxFor(image.width, image.height, widthFraction: box.widthFraction, heightFraction: box.heightFraction, centerX: box.centerX, centerY: box.centerY);
      image = img.copyCrop(image, x: c.x, y: c.y, width: c.width, height: c.height);
    }
    final longest = image.width > image.height ? image.width : image.height;
    if (longest > maxSide) {
      image = image.width >= image.height ? img.copyResize(image, width: maxSide) : img.copyResize(image, height: maxSide);
    }

    final out = '$path.${box == null ? 'full' : 'box'}.jpg';
    File(out).writeAsBytesSync(img.encodeJpg(image, quality: 92));
    return out;
  });
}
