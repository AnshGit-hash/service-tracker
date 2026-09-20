import 'dart:async';

import 'package:flutter/widgets.dart';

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
