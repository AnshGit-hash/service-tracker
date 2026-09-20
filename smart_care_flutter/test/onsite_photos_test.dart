import 'package:flutter_test/flutter_test.dart';
import 'package:smart_care_flutter/core/onsite_photos.dart';

void main() {
  group('check-in photos', () {
    test('nothing picked: all three required kinds are missing, in order', () {
      expect(missingVisitPhotoKinds([]), [VisitPhotoKind.serial, VisitPhotoKind.product, VisitPhotoKind.issue]);
    });

    test('only what is still missing is reported', () {
      expect(missingVisitPhotoKinds([VisitPhotoKind.product]), [VisitPhotoKind.serial, VisitPhotoKind.issue]);
      expect(missingVisitPhotoKinds([VisitPhotoKind.serial, VisitPhotoKind.issue]), [VisitPhotoKind.product]);
    });

    test('several photos of one kind still count once', () {
      expect(missingVisitPhotoKinds([VisitPhotoKind.serial, VisitPhotoKind.serial]), [VisitPhotoKind.product, VisitPhotoKind.issue]);
    });

    test('the optional "other" photo never satisfies a required one', () {
      expect(missingVisitPhotoKinds([VisitPhotoKind.other, VisitPhotoKind.other, VisitPhotoKind.other]).length, 3);
    });

    test('serial + product + issue is enough to start', () {
      expect(missingVisitPhotoKinds([VisitPhotoKind.serial, VisitPhotoKind.product, VisitPhotoKind.issue]), isEmpty);
    });

    test('kind names match what the server expects', () {
      expect(VisitPhotoKind.values.map((k) => k.name), ['serial', 'product', 'issue', 'other']);
    });
  });

  group('upload content type', () {
    test('png and webp are kept, everything else is uploaded as jpeg', () {
      expect(imageContentType('a.PNG'), 'image/png');
      expect(imageContentType('a.webp'), 'image/webp');
      expect(imageContentType('IMG_0001.jpg'), 'image/jpeg');
      expect(imageContentType('IMG_0001.HEIC'), 'image/jpeg');
      expect(imageContentType('noextension'), 'image/jpeg');
    });
  });
}
