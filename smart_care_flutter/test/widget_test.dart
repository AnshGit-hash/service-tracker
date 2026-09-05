import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/main.dart';

void main() {
  testWidgets('SmartCare login screen renders', (tester) async {
    SharedPreferences.setMockInitialValues({});
    await tester.pumpWidget(const SmartCareApp());
    await tester.pumpAndSettle();

    expect(find.text('SmartCare'), findsOneWidget);
    expect(find.text('Sign in'), findsOneWidget);
    expect(find.text('Track a repair without signing in'), findsOneWidget);
  });
}
