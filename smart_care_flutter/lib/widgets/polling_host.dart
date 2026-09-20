import 'dart:async';

import 'package:flutter/widgets.dart';
import 'package:provider/provider.dart';

import '../core/alerts.dart';

/// Calls [onTick] every [every] while the app is in the foreground, and once
/// immediately each time it comes back to the foreground. This is what makes
/// alerts arrive without the user pulling to refresh.
class PollingHost extends StatefulWidget {
  const PollingHost({super.key, required this.every, required this.onTick, required this.child});
  final Duration every;
  final Future<void> Function() onTick;
  final Widget child;

  @override
  State<PollingHost> createState() => _PollingHostState();
}

class _PollingHostState extends State<PollingHost> with WidgetsBindingObserver {
  Timer? _timer;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _start();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _timer?.cancel();
    super.dispose();
  }

  void _start() {
    _timer?.cancel();
    _timer = Timer.periodic(widget.every, (_) => _tick());
  }

  Future<void> _tick() async {
    if (_busy || !mounted) return; // never stack refreshes on a slow connection
    _busy = true;
    try {
      await widget.onTick();
    } catch (_) {
      // A failed background refresh is silent; the next one tries again.
    } finally {
      _busy = false;
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _tick();
      _start();
    } else if (state == AppLifecycleState.paused) {
      _timer?.cancel();
      _timer = null;
    }
  }

  @override
  Widget build(BuildContext context) => widget.child;
}

/// Keeps the signed-in user's notification inbox fresh (every minute while the
/// app is open, and again on return to it) and tells the screen underneath when
/// something new arrived, so it can reload the records the notification is about.
class AlertsSync extends StatefulWidget {
  const AlertsSync({super.key, this.onArrival, required this.child});
  final VoidCallback? onArrival;
  final Widget child;

  @override
  State<AlertsSync> createState() => _AlertsSyncState();
}

class _AlertsSyncState extends State<AlertsSync> {
  late final AlertsStore _store = context.read<AlertsStore>();
  // Read now, not lazily: read on first use it would already include the very
  // arrival it is meant to detect, so the first alert after start-up was missed.
  late int _seen;

  @override
  void initState() {
    super.initState();
    _seen = _store.arrivals;
    _store.addListener(_check);
  }

  @override
  void dispose() {
    _store.removeListener(_check);
    super.dispose();
  }

  void _check() {
    if (_store.arrivals == _seen) return;
    _seen = _store.arrivals;
    widget.onArrival?.call();
  }

  @override
  Widget build(BuildContext context) => PollingHost(every: const Duration(minutes: 1), onTick: _store.refresh, child: widget.child);
}
