import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import 'screens/auth/login_screen.dart';
import 'screens/shell/app_shell.dart';
import 'state/app_state.dart';
import 'theme/app_theme.dart';

void main() {
  runApp(const SmartCareApp());
}

final _messengerKey = GlobalKey<ScaffoldMessengerState>();

class SmartCareApp extends StatelessWidget {
  const SmartCareApp({super.key});

  @override
  Widget build(BuildContext context) {
    return ChangeNotifierProvider(
      create: (_) => AppState(),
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
  }
}

class _Root extends StatefulWidget {
  const _Root();
  @override
  State<_Root> createState() => _RootState();
}

class _RootState extends State<_Root> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final state = context.read<AppState>();
      state.toast.addListener(() {
        final req = state.toast.value;
        if (req == null) return;
        _messengerKey.currentState?.hideCurrentSnackBar();
        _messengerKey.currentState?.showSnackBar(SnackBar(
          duration: const Duration(milliseconds: 2600),
          content: Row(
            children: [
              Icon(req.icon ?? PhosphorIconsRegular.checkCircle, size: 16, color: AppColors.accent),
              const SizedBox(width: 10),
              Expanded(child: Text(req.message)),
            ],
          ),
        ));
      });
    });
  }

  @override
  Widget build(BuildContext context) {
    final signedIn = context.select<AppState, bool>((s) => s.signedIn);
    return signedIn ? const AppShell() : const LoginScreen();
  }
}
