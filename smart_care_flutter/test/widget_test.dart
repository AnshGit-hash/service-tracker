import 'package:flutter_test/flutter_test.dart';
import 'package:smart_care_flutter/main.dart';

void main() {
  testWidgets('SmartCare login screen renders', (tester) async {
    await tester.pumpWidget(const SmartCareApp());
    await tester.pumpAndSettle();

    expect(find.text('SmartCare'), findsOneWidget);
    expect(find.text('Sign In'), findsOneWidget);
    expect(find.text('Track RMA'), findsOneWidget);
  });
}
