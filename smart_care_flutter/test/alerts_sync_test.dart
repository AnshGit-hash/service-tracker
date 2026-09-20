import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:smart_care_flutter/core/alerts.dart';
import 'package:smart_care_flutter/core/session.dart';
import 'package:smart_care_flutter/widgets/polling_host.dart';

/// A store we can push arrivals into without a server.
class _Store extends AlertsStore {
  _Store(super.session);
  void poke() => notifyListeners();
  void arrive() {
    arrivals++;
    notifyListeners();
  }
}

void main() {
  testWidgets('every alert that arrives reloads the screen, including the first one after start-up', (tester) async {
    final store = _Store(AppSession());
    var reloads = 0;
    await tester.pumpWidget(
      ChangeNotifierProvider<AlertsStore>.value(
        value: store,
        child: MaterialApp(home: AlertsSync(onArrival: () => reloads++, child: const SizedBox())),
      ),
    );

    store.arrive();
    expect(reloads, 1, reason: 'the first arrival used to be swallowed');
    store.arrive();
    expect(reloads, 2);
  });

  testWidgets('an unrelated change to the inbox does not reload anything', (tester) async {
    final store = _Store(AppSession());
    var reloads = 0;
    await tester.pumpWidget(
      ChangeNotifierProvider<AlertsStore>.value(
        value: store,
        child: MaterialApp(home: AlertsSync(onArrival: () => reloads++, child: const SizedBox())),
      ),
    );
    store.poke();
    expect(reloads, 0);
  });

  testWidgets('an alert already waiting when the screen appears is not treated as new', (tester) async {
    final store = _Store(AppSession())..arrive();
    var reloads = 0;
    await tester.pumpWidget(
      ChangeNotifierProvider<AlertsStore>.value(
        value: store,
        child: MaterialApp(home: AlertsSync(onArrival: () => reloads++, child: const SizedBox())),
      ),
    );
    store.arrive();
    expect(reloads, 1);
  });
}
