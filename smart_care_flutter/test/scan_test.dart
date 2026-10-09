import 'package:flutter_test/flutter_test.dart';
import 'package:smart_care_flutter/widgets/scan_screen.dart';

void main() {
  test('an RMA slip is recognised, a serial number is not', () {
    expect(looksLikeRmaCode('2026-DF8FC0'), isTrue);
    expect(looksLikeRmaCode(' 2026-df8fc0 '), isTrue);
    expect(looksLikeRmaCode('2026-1680E8'), isTrue);
    expect(looksLikeRmaCode('ZL04UN2Y2607D15084'), isFalse);
    expect(looksLikeRmaCode('C1148829371'), isFalse);
    expect(looksLikeRmaCode('2026-DF8FC'), isFalse);
    expect(looksLikeRmaCode(''), isFalse);
  });

  test('new random codes (alphabet without 0 1 I O) are recognised at 6 to 8 characters', () {
    expect(looksLikeRmaCode('2026-K7M2QX'), isTrue);
    expect(looksLikeRmaCode('2026-k7m2qx'), isTrue);
    expect(looksLikeRmaCode('2026-K7M2QXP'), isTrue); // 7
    expect(looksLikeRmaCode('2026-K7M2QXPZ'), isTrue); // 8
    expect(looksLikeRmaCode('2026-K7M2QXPZ9'), isFalse); // 9
    expect(looksLikeRmaCode('2026-K7M2Q'), isFalse); // 5
    expect(looksLikeRmaCode('2026-K7M2OX'), isFalse, reason: 'O is not in the alphabet and not hex');
    expect(looksLikeRmaCode('2026-K7M21X'), isFalse, reason: '1 is not in the alphabet and the code is not hex');
    expect(looksLikeRmaCode('2026-K7M2Q!'), isFalse);
    expect(looksLikeRmaCode('K7M2QX'), isFalse, reason: 'the year prefix is required');
    expect(looksLikeRmaCode('2026-000000'), isTrue, reason: 'old hex codes still work');
  });
}
