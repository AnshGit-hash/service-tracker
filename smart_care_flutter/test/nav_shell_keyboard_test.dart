import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_care_flutter/core/alerts.dart';
import 'package:smart_care_flutter/core/api_client.dart';
import 'package:smart_care_flutter/core/offline_queue.dart';
import 'package:smart_care_flutter/core/session.dart';
import 'package:smart_care_flutter/theme/app_theme.dart';
import 'package:smart_care_flutter/theme/ph_icons.dart';
import 'package:smart_care_flutter/widgets/bottom_nav.dart';

/// A tab in the role shells is its own Scaffold inside the shell's Scaffold. When the keyboard opened
/// (typing in a search bar) both took the keyboard's height off, so the tab was left with no room:
/// a "bottom overflowed" stripe and a black page. These check that a tab keeps its room with the keyboard up.
void main() {
  Future<void> pumpShell(WidgetTester tester) async {
    SharedPreferences.setMockInitialValues({});
    tester.view.physicalSize = const Size(1000, 2000); // 500 x 1000 logical
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    addTearDown(tester.view.resetViewInsets);

    final session = AppSession()
      ..api.token = 't'
      ..user = UserSession(id: 'u1', name: 'User', role: 'firmAdmin');
    await session.queue.load('u1');

    final tab = Scaffold(
      appBar: AppBar(title: const Text('Service requests')),
      body: Column(
        children: [
          const Padding(padding: EdgeInsets.all(8), child: TextField(key: Key('search'))),
          Expanded(child: ListView(children: [for (var i = 0; i < 30; i++) ListTile(title: Text('Row $i'))])),
        ],
      ),
    );

    await tester.pumpWidget(
      MultiProvider(
        providers: [
          ChangeNotifierProvider<AppSession>.value(value: session),
          ChangeNotifierProvider<OfflineQueue>.value(value: session.queue),
          ChangeNotifierProvider<AlertsStore>.value(value: session.alerts),
        ],
        child: MaterialApp(
          theme: AppTheme.dark,
          home: NavShell(
            index: 0,
            onTap: (_) {},
            tabs: [
              NavSpec(icon: PhosphorIconsRegular.house, iconFilled: PhosphorIconsFill.house, label: 'Home', screen: tab),
              NavSpec(icon: PhosphorIconsRegular.house, iconFilled: PhosphorIconsFill.house, label: 'Other', screen: const SizedBox()),
            ],
          ),
        ),
      ),
    );
    await tester.pump();
  }

  /// What the keyboard does: takes [logical] pixels off the bottom of the screen.
  void keyboardUp(WidgetTester tester, double logical) {
    tester.view.viewInsets = FakeViewPadding(bottom: logical * tester.view.devicePixelRatio);
  }

  testWidgets('with no keyboard the tab fills the space above the bar', (tester) async {
    await pumpShell(tester);
    expect(tester.takeException(), isNull);
    expect(tester.getSize(find.byType(ListView)).height, greaterThan(500));
  });

  testWidgets('with the keyboard up the list keeps room and nothing overflows', (tester) async {
    await pumpShell(tester);
    final before = tester.getSize(find.byType(ListView)).height;

    keyboardUp(tester, 350);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    expect(tester.takeException(), isNull, reason: 'no "bottom overflowed" error');
    final after = tester.getSize(find.byType(ListView)).height;
    // 1000 tall - 350 keyboard - app bar - search box - nav bar: still a usable list.
    expect(after, greaterThan(150), reason: 'the keyboard used to take its height off twice, leaving nothing');
    expect(after, lessThan(before));
  });

  testWidgets('the list is not squeezed by more than the keyboard and the bar', (tester) async {
    await pumpShell(tester);
    final before = tester.getSize(find.byType(ListView)).height;
    keyboardUp(tester, 350);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    final after = tester.getSize(find.byType(ListView)).height;
    expect(before - after, lessThanOrEqualTo(350), reason: 'only the keyboard\'s height is taken once');
  });
}
