import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import 'auth/login_screen.dart';
import 'core/alerts.dart';
import 'core/offline_queue.dart';
import 'core/session.dart';
import 'dashboard/dashboard_shell.dart';
import 'theme/app_theme.dart';
import 'theme/ph_icons.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const SmartCareApp());
}

final _messengerKey = GlobalKey<ScaffoldMessengerState>();

class SmartCareApp extends StatelessWidget {
  const SmartCareApp({super.key});

  @override
  Widget build(BuildContext context) {
    return ChangeNotifierProvider(
      create: (_) => AppSession()..restore(),
      child: Builder(builder: (context) {
        final session = context.read<AppSession>();
        return MultiProvider(
          providers: [
            ChangeNotifierProvider<OfflineQueue>.value(value: session.queue),
            ChangeNotifierProvider<AlertsStore>.value(value: session.alerts),
          ],
          child: MaterialApp(
            title: 'SmartCare',
            debugShowCheckedModeBanner: false,
            scaffoldMessengerKey: _messengerKey,
            theme: AppTheme.dark,
            darkTheme: AppTheme.dark,
            themeMode: ThemeMode.dark,
            home: const _Root(),
          ),
        );
      }),
    );
  }
}

class _Root extends StatefulWidget {
  const _Root();
  @override
  State<_Root> createState() => _RootState();
}

class _RootState extends State<_Root> with WidgetsBindingObserver {
  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // Back from the background (often: back in signal) — flush the offline queue.
    if (state == AppLifecycleState.resumed) context.read<AppSession>().queue.sync();
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final session = context.read<AppSession>();
      session.toast.addListener(() {
        final req = session.toast.value;
        if (req == null) return;
        _messengerKey.currentState?.hideCurrentSnackBar();
        _messengerKey.currentState?.showSnackBar(SnackBar(
          duration: const Duration(milliseconds: 2800),
          backgroundColor: req.error ? AppColors.dangerGround : AppColors.surface,
          content: Row(
            children: [
              Icon(
                req.error ? PhosphorIconsRegular.warningCircle : PhosphorIconsRegular.checkCircle,
                size: 16,
                color: req.error ? AppColors.dangerText : AppColors.accent,
              ),
              const SizedBox(width: 10),
              Expanded(child: Text(req.message, style: TextStyle(color: req.error ? AppColors.dangerFg : AppColors.text))),
            ],
          ),
        ));
      });
    });
  }

  @override
  Widget build(BuildContext context) {
    final session = context.watch<AppSession>();
    if (session.restoring) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }
    return session.signedIn ? const DashboardShell() : const LoginScreen();
  }
}
