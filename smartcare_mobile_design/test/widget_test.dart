import 'package:flutter_test/flutter_test.dart';

import 'package:smartcare_mobile/main.dart';

void main() {
  testWidgets('App boots to the login screen', (WidgetTester tester) async {
    await tester.pumpWidget(const SmartCareApp());
    await tester.pumpAndSettle();

    expect(find.text('SmartCare'), findsOneWidget);
    expect(find.text('Sign in'), findsOneWidget);
  });
}
