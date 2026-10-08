import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import '../../models/enums.dart';
import '../../sheets/misc_sheets.dart';
import '../../state/app_state.dart';
import '../../state/role_meta.dart';
import '../../theme/app_theme.dart';
import '../../widgets/common.dart';
import 'track_screen.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});
  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  AppRole _demoRole = AppRole.customer;
  final _ident = TextEditingController();
  final _pass = TextEditingController(text: kDemoPassword);
  String? _error;
  bool _verifying = false;

  @override
  void initState() {
    super.initState();
    _ident.text = kRoleMeta[_demoRole]!.identifier;
  }

  void _pickDemoRole(AppRole r) {
    setState(() {
      _demoRole = r;
      _ident.text = kRoleMeta[r]!.identifier;
      _pass.text = kDemoPassword;
      _error = null;
    });
  }

  void _submit() {
    final id = _ident.text.trim();
    if (id.isEmpty || _pass.text.trim().isEmpty) {
      setState(() => _error = 'Enter your credentials to continue.');
      return;
    }
    if (id == '9876543210') {
      showDuplicateAccountSheet(
        context,
        pickCustomer: () => context.read<AppState>().signIn(AppRole.customer),
        pickEmployee: () => context.read<AppState>().signIn(AppRole.employee),
      );
      return;
    }
    setState(() => _error = null);
    context.read<AppState>().signIn(_demoRole);
  }

  void _biometric() async {
    setState(() => _verifying = true);
    await Future.delayed(const Duration(milliseconds: 450));
    if (!mounted) return;
    context.read<AppState>().showToast('Face ID verified', icon: Icons.verified_user_outlined);
    context.read<AppState>().signIn(_demoRole);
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
              Container(
                width: 56,
                height: 56,
                decoration: BoxDecoration(color: AppColors.accent, borderRadius: BorderRadius.circular(12)),
                alignment: Alignment.center,
                child: const Icon(PhosphorIconsFill.shieldCheck, color: Colors.white, size: 28),
              ),
              const SizedBox(height: 18),
              const Text('SmartCare', style: TextStyle(fontSize: 30, fontWeight: FontWeight.w500, letterSpacing: -0.4)),
              const SizedBox(height: 7),
              Text(
                'Service status tracking for your firm, your engineers and your customers.',
                style: TextStyle(fontSize: 13.5, color: AppColors.textMuted(0.55), height: 1.4),
              ),
              const SizedBox(height: 26),
              ScField(label: 'Email, phone or username', controller: _ident, hint: 'you@firm.in'),
              const SizedBox(height: 14),
              ScField(label: 'Password', controller: _pass, obscure: true, hint: '••••••••'),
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
              Row(
                children: [
                  Expanded(child: ScButton(label: _verifying ? 'Verifying…' : 'Sign in', onTap: _verifying ? null : _submit)),
                  const SizedBox(width: 10),
                  ScButton(label: '', icon: PhosphorIconsRegular.fingerprint, kind: ScButtonKind.secondary, onTap: _verifying ? null : _biometric),
                ],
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
                  Text('Forgot?', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.4))),
                ],
              ),
              const SizedBox(height: 30),
              Container(height: 1, color: AppColors.divider),
              const SizedBox(height: 16),
              Text('Demo accounts', style: TextStyle(fontSize: 11, letterSpacing: 1, color: AppColors.textMuted(0.45), fontWeight: FontWeight.w600)),
              const SizedBox(height: 10),
              Wrap(
                spacing: 7,
                runSpacing: 7,
                children: AppRole.values.map((r) {
                  final sel = r == _demoRole;
                  return Material(
                    color: Colors.transparent,
                    child: InkWell(
                      onTap: () => _pickDemoRole(r),
                      borderRadius: BorderRadius.circular(8),
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
                        decoration: BoxDecoration(border: Border.all(color: sel ? AppColors.accent : AppColors.divider), borderRadius: BorderRadius.circular(8)),
                        child: Text(r.label, style: TextStyle(fontSize: 12, fontWeight: FontWeight.w500, color: sel ? AppColors.accent : AppColors.text)),
                      ),
                    ),
                  );
                }).toList(),
              ),
              const SizedBox(height: 12),
              Text(
                'Demo credentials are pre-filled for the role picked above. Try 9876543210 to see the duplicate-account picker.',
                style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.45), height: 1.4),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
