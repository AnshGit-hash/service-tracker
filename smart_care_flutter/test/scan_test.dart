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
}
