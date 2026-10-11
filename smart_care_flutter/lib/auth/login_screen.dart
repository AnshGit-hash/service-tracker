import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/helpers.dart';
import '../core/session.dart';
import '../public/register_screen.dart';
import '../public/track_screen.dart';
import '../theme/app_theme.dart';
import '../theme/ph_icons.dart';
import '../widgets/common.dart';
import '../widgets/sheet_scaffold.dart';
import 'forgot_password_screen.dart';
import 'otp_login_screen.dart';
import '../core/store_policy.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});
  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final _identifier = TextEditingController();
  final _password = TextEditingController();
  bool _submitting = false;
  String? _error;
  bool _showServerField = false;
  late final _serverCtl = TextEditingController(text: context.read<AppSession>().api.baseUrl);

  Future<void> _submit({String? selectedUserId}) async {
    final id = _identifier.text.trim();
    final pass = _password.text;
    if (id.isEmpty || pass.isEmpty) {
      setState(() => _error = 'Enter your email/phone and password.');
      return;
    }
    setState(() {
      _submitting = true;
      _error = null;
    });
    final session = context.read<AppSession>();
    // The server field exists only in debug builds; release always uses production.
    if (kDebugMode && _serverCtl.text.trim().isNotEmpty) await session.setServerOverride(_serverCtl.text);
    try {
      final result = await session.api.request('POST', '/api/auth/login', body: {
        'identifier': id,
        'password': pass,
        'selectedUserId': ?selectedUserId,
      });
      final data = result.data as Map<String, dynamic>;
      if (data['action'] == 'select_user') {
        if (!mounted) return;
        setState(() => _submitting = false);
        final choices = (data['choices'] as List).cast<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
        _showAccountPicker(choices);
        return;
      }
      final user = Map<String, dynamic>.from(data['user'] as Map);
      final token = data['token'] as String;
      await session.saveSession(token, user);
      if (user['masterOverride'] == true) {
        final by = (user['impersonatedBy'] as Map?)?['name'];
        session.showToast('Signed in with master override${by != null ? ' by $by' : ''}.');
      } else if (!hideBusinessSubscriptionUi && user['isGracePeriod'] == true) {
        session.showToast("Your firm's subscription is in its grace period.", error: true);
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  void _showAccountPicker(List<Map<String, dynamic>> choices) {
    showScSheet(
      context,
      title: 'Multiple accounts found',
      subtitle: 'Pick the one you want to sign in to',
      child: Column(
        children: choices.map((c) {
          final name = '${c['name'] ?? 'Account'}';
          // The server no longer sends a role (or phone) here; show what it does send.
          final sub = [c['firmName'], c['email']].where((e) => e != null && '$e'.isNotEmpty).join(' · ');
          return Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: MenuRow(
              icon: PhosphorIconsRegular.user,
              label: name,
              sub: sub.isEmpty ? '—' : sub,
              onTap: () {
                Navigator.of(context).pop();
                _submit(selectedUserId: '${c['id']}');
              },
            ),
          );
        }).toList(),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(22, 26, 22, 24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const BrandMark(),
              const SizedBox(height: 18),
              const Text('SmartCare', style: TextStyle(fontSize: 30, fontWeight: FontWeight.w500, letterSpacing: -0.4)),
              const SizedBox(height: 7),
              Text(
                'Service status tracking for your firm, your engineers and your customers.',
                style: TextStyle(fontSize: 13.5, color: AppColors.textMuted(0.55), height: 1.4),
              ),
              const SizedBox(height: 26),
              ScField(label: 'Email, phone or username', controller: _identifier, hint: 'you@firm.in'),
              const SizedBox(height: 14),
              ScField(label: 'Password', controller: _password, obscure: true, hint: '••••••••'),
              if (_error != null) ...[
                const SizedBox(height: 12),
                Row(
                  children: [
                    const Icon(PhosphorIconsRegular.warningCircle, size: 14, color: AppColors.dangerText),
                    const SizedBox(width: 6),
                    Expanded(child: Text(_error!, style: const TextStyle(fontSize: 12, color: AppColors.dangerText))),
                  ],
                ),
              ],
              const SizedBox(height: 14),
              ScButton(label: _submitting ? 'Signing in…' : 'Sign in', expand: true, onTap: _submitting ? null : () => _submit()),
              const SizedBox(height: 9),
              ScButton(
                label: 'Sign in with OTP instead',
                kind: ScButtonKind.secondary,
                expand: true,
                onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const OtpLoginScreen())),
              ),
              const SizedBox(height: 10),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  TextButton(
                    style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap),
                    onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const TrackScreen())),
                    child: const Text('Track a repair without signing in', style: TextStyle(fontSize: 12, color: AppColors.accent, fontWeight: FontWeight.w500)),
                  ),
                  TextButton(
                    style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap),
                    onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ForgotPasswordScreen())),
                    child: Text('Forgot?', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.6))),
                  ),
                ],
              ),
              const SizedBox(height: 22),
              const FadeRule(alpha: 0.16),
              const SizedBox(height: 16),
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Text("New to SmartCare? ", style: TextStyle(fontSize: 12.5, color: AppColors.textMuted(0.55))),
                  TextButton(
                    style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap),
                    onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const RegisterScreen())),
                    child: const Text('Create an account', style: TextStyle(fontSize: 12.5, color: AppColors.accent, fontWeight: FontWeight.w500)),
                  ),
                ],
              ),
              const SizedBox(height: 18),
              if (kDebugMode) Center(
                child: TextButton(
                  style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap),
                  onPressed: () => setState(() => _showServerField = !_showServerField),
                  child: Text(_showServerField ? 'Hide server settings' : 'Server settings', style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.4))),
                ),
              ),
              if (kDebugMode && _showServerField) ...[
                const SizedBox(height: 10),
                ScField(label: 'API server', controller: _serverCtl, hint: 'https://smarttcare.com', onChanged: (v) => context.read<AppSession>().setServerOverride(v)),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
