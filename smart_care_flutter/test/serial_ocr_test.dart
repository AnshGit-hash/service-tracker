import 'package:flutter_test/flutter_test.dart';
import 'package:smart_care_flutter/core/barcode_pick.dart';
import 'package:smart_care_flutter/core/serial_ocr.dart';

void main() {
  group('serial candidates from a label', () {
    test('the ZOEL switch sticker: the serial under the barcode, not the model, phone number or website', () {
      final lines = [
        'ZOEL',
        'Product Model:ZL-NU208UGFS-AI',
        'Description:8 PORT GIGA 1SFP POE SWITCH 150W',
        'Quantity:1 Manufactured in; Nov 2025',
        'MRP:(inclusive of all taxes): 8890/-',
        'MARKETED & SERVICED BY : ZOEL INDIA',
        'HELPLINE: +91-9598640640 /WWW.zoelindia.com',
        'ZL08FGS2Y2511BAI26961',
      ];
      final c = serialCandidates(lines);
      expect(c.first, 'ZL08FGS2Y2511BAI26961');
      expect(c, isNot(contains('91-9598640640')));
      expect(c, isNot(contains('9598640640')));
      expect(c.every((x) => !x.contains('ZOELINDIA') && !x.contains('WWW')), isTrue);
    });

    test('the same label read as one block of text still finds it', () {
      final c = serialCandidates(['Product Model:ZL-NU208UGFS-AI Description:8 PORT GIGA 1SFP POE SWITCH 150W HELPLINE: +91-9598640640 ZL08FGS2Y2511BAI26961']);
      expect(c.first, 'ZL08FGS2Y2511BAI26961');
    });

    test('a labelled serial number wins: S/N, SN, Serial No, Sr No', () {
      expect(serialCandidates(['Model: ABC-1234', 'S/N: 4A2B9K7Q11', 'Made in China']).first, '4A2B9K7Q11');
      expect(serialCandidates(['SN:ZL04UN2Y2607D15084']).first, 'ZL04UN2Y2607D15084');
      expect(serialCandidates(['Serial No. C1148829371']).first, 'C1148829371');
      expect(serialCandidates(['SR NO 2109384756', 'MFG DATE 09/2025']).first, '2109384756');
      expect(serialCandidates(['SERIAL NUMBER : abc123xyz9']).first, 'ABC123XYZ9');
    });

    test('the value on the line after a lone label', () {
      expect(serialCandidates(['Serial Number', 'ZL04UN2Y2607D15084', 'Model ZL-8']).first, 'ZL04UN2Y2607D15084');
    });

    test('a spaced-out serial is offered joined as well', () {
      expect(serialCandidates(['S/N: ZL04 UN2Y 2607']), contains('ZL04UN2Y2607'));
    });

    test('dates, ratings, prices and plain words are not serial numbers', () {
      final c = serialCandidates(['DC12V 2A', '150W', '12/09/2025', '2025-09-12', 'Nov 2025', 'MRP 8890/-', 'ZOEL INDIA', 'MADE IN CHINA']);
      expect(c, isEmpty);
    });

    test('phone numbers in any spelling are not serial numbers', () {
      expect(serialCandidates(['Call +91-9598640640', '+91 9598640640', '09598640640', '9598640640']), isEmpty);
    });

    test('a bare number can be a serial when nothing else fits', () {
      expect(serialCandidates(['2109384756']).first, '2109384756');
    });

    test('results are upper-cased, without repeats and capped', () {
      final c = serialCandidates(['ab12cd34ef', 'AB12CD34EF', 'x'], max: 3);
      expect(c, ['AB12CD34EF']);
      final many = [for (var i = 0; i < 20; i++) 'SER${i}A${i}B${i}C99'];
      expect(serialCandidates(many).length, 8);
    });

    test('empty and blank input', () {
      expect(serialCandidates(const []), isEmpty);
      expect(serialCandidates(['', '   ']), isEmpty);
    });

    test('OCR punctuation around the token is trimmed', () {
      expect(serialCandidates(['[ZL08FGS2Y2511BAI26961]']).first, 'ZL08FGS2Y2511BAI26961');
      expect(serialCandidates(['(SN) ZL08FGS2Y2511BAI26961.']).first, 'ZL08FGS2Y2511BAI26961');
    });
  });

  group('letters that are really digits', () {
    test('an O next to a digit is a zero', () {
      expect(digitCorrected('ZLO8FGS2Y2511BAI26961'), 'ZL08FGS2Y2511BAI26961');
      expect(digitCorrected('12O45'), '12045');
      expect(digitCorrected('O123'), '0123');
      expect(digitCorrected('ABC12O'), 'ABC120');
    });

    test('I, L, S, B, Z become digits only with a digit on both sides', () {
      expect(digitCorrected('12I45'), '12145');
      expect(digitCorrected('12S45'), '12545');
      expect(digitCorrected('12B45'), '12845');
      expect(digitCorrected('12Z45'), '12245');
      expect(digitCorrected('BAI26961'), 'BAI26961', reason: 'the I has a letter on one side: left alone');
      expect(digitCorrected('ABCDEF'), 'ABCDEF');
    });

    test('a letter O among letters stays a letter', () => expect(digitCorrected('ZOEL'), 'ZOEL'));

    test('the real photo: the raw reading first, the corrected one right after it', () {
      final c = serialCandidates(['Product Model:ZL-NU208UGFS-AI', 'HELPLINE: +91-9598640 640 www.zoelindia.com', 'ZLO8FGS2Y2511BAI26961']);
      expect(c.first, 'ZLO8FGS2Y2511BAI26961');
      expect(c[1], 'ZL08FGS2Y2511BAI26961');
      expect(c.any((x) => x.startsWith('91-')), isFalse, reason: 'the split-up phone number is not offered');
    });

    test('Apple Vision draws the I of BAI26961 as a pipe: it stays inside the serial number', () {
      final c = serialCandidates(['Product Model:ZL-NU208UGFS-AI', 'HELPLINE: +91-9598640640 /WWW.zoelindia.com', 'ZL08FGS2Y2511BA|26961']);
      expect(c.first, 'ZL08FGS2Y2511BAI26961');
    });

    test('a pipe with spaces around it is still just a separator', () {
      expect(serialCandidates(['AB12CD34EF | GH56IJ78KL']), ['AB12CD34EF', 'GH56IJ78KL']);
    });

    test('a reading that needs no correction gets no extra', () {
      final c = serialCandidates(['ZL08FGS2Y2511BAI26961']);
      expect(c, ['ZL08FGS2Y2511BAI26961']);
    });
  });

  group('serial likelihood of a barcode', () {
    test('a serial number beats a model code, a phone number and a product barcode', () {
      final serial = serialLikelihood('ZL08FGS2Y2511BAI26961');
      expect(serial, greaterThan(serialLikelihood('ZL-NU208UGFS-AI')));
      expect(serial, greaterThan(serialLikelihood('9598640640')));
      expect(serial, greaterThan(serialLikelihood('8901234567890')));
      expect(serial, greaterThan(serialLikelihood('12')));
    });
  });

  group('several barcodes in the frame', () {
    test('one barcode seen many times is one barcode', () {
      final c = BarcodeCollector();
      for (var i = 0; i < 4; i++) {
        c.add('ZL08FGS2Y2511BAI26961', format: 'Code 128');
      }
      expect(c.single, 'ZL08FGS2Y2511BAI26961');
      expect(c.length, 1);
      expect(c.formatOf('ZL08FGS2Y2511BAI26961'), 'Code 128');
    });

    test('several are not settled by whichever came first: the likeliest serial number is first', () {
      final c = BarcodeCollector()
        ..add('8901234567890', format: 'EAN-13')
        ..add('ZL-NU208UGFS-AI', format: 'Code 128')
        ..add('ZL08FGS2Y2511BAI26961', format: 'Code 128')
        ..add('9598640640');
      expect(c.single, isNull);
      expect(c.length, 4);
      expect(c.ranked().first, 'ZL08FGS2Y2511BAI26961');
    });

    test('blank reads are ignored; an empty collector has nothing', () {
      final c = BarcodeCollector()
        ..add(null)
        ..add('   ');
      expect(c.isEmpty, isTrue);
      expect(c.single, isNull);
      expect(c.ranked(), isEmpty);
    });

    test('equally likely codes keep the order they were seen in', () {
      final c = BarcodeCollector()
        ..add('AAAA1111BBBB')
        ..add('CCCC2222DDDD');
      expect(c.ranked(), ['AAAA1111BBBB', 'CCCC2222DDDD']);
    });

    test('clear starts again', () {
      final c = BarcodeCollector()..add('ABC12345XYZ');
      c.clear();
      expect(c.isEmpty, isTrue);
    });
  });
}
