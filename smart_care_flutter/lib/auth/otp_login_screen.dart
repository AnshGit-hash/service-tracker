import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/helpers.dart';
import '../core/session.dart';
import '../theme/app_theme.dart';
import '../theme/ph_icons.dart';
import '../widgets/common.dart';

enum _Step { identifier, select, otp }

/// Mirrors forgot_password_screen.dart's send/select/verify shape, but ends
/// in a real sign-in (same WhatsApp OTP template as password reset and
/// service closure) instead of a password change.
class OtpLoginScreen extends StatefulWidget {
  const OtpLoginScreen({super.key});
  @override
  State<OtpLoginScreen> createState() => _OtpLoginScreenState();
}

class _OtpLoginScreenState extends State<OtpLoginScreen> {
  _Step _step = _Step.identifier;
  final _identifier = TextEditingController();
  final _otp = TextEditingController();
  bool _busy = false;
  String? _error;
  List<Map<String, dynamic>> _choices = [];
  Map<String, dynamic>? _selectedUser;
  String? _maskedPhone;

  Future<void> _sendOtp({Map<String, dynamic>? user}) async {
    if (user == null && _identifier.text.trim().isEmpty) {
      setState(() => _error = 'Enter your email or phone.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    final api = context.read<AppSession>().api;
    try {
      final res = await api.request('POST', '/api/auth/login-otp/send', body: {
        'identifier': _identifier.text.trim(),
        if (user != null) 'selectedUserId': '${user['id']}',
      });
      final data = res.data as Map<String, dynamic>;
      if (!mounted) return;
      if (data['action'] == 'select_user') {
        setState(() {
          _choices = (data['choices'] as List).cast<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
          _step = _Step.select;
        });
        return;
      }
      if (!mounted) return;
      setState(() {
        // `userId` is an opaque token: hand it back to the server unchanged.
        _selectedUser = {'id': data['userId'] ?? user?['id']};
        _maskedPhone = data['maskedPhone']?.toString();
        _step = _Step.otp;
      });
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _verify() async {
    if (_otp.text.trim().isEmpty) {
      setState(() => _error = 'Enter the OTP sent to your WhatsApp.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    final session = context.read<AppSession>();
    try {
      final res = await session.api.request('POST', '/api/auth/login-otp/verify', body: {
        'selectedUserId': '${_selectedUser!['id']}',
        'otp': _otp.text.trim(),
      });
      final data = res.data as Map<String, dynamic>;
      final user = Map<String, dynamic>.from(data['user'] as Map);
      final token = data['token'] as String;
      await session.saveSession(token, user);
      if (mounted) Navigator.of(context).pop();
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: const AppHeader(title: 'Sign in with OTP'),
      body: Padding(
        padding: const EdgeInsets.fromLTRB(20, 4, 20, 24),
        child: SingleChildScrollView(child: _body()),
      ),
    );
  }

  Widget _body() {
    switch (_step) {
      case _Step.identifier:
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Enter your account email or phone number and we\'ll send a sign-in code to your WhatsApp.',
                style: TextStyle(fontSize: 13, color: AppColors.textMuted(0.6), height: 1.5)),
            const SizedBox(height: 18),
            ScField(label: 'Email or phone', controller: _identifier, hint: 'you@firm.in'),
            if (_error != null) _errorLine(),
            const SizedBox(height: 18),
            ScButton(label: _busy ? 'Sending…' : 'Send OTP', expand: true, onTap: _busy ? null : () => _sendOtp()),
          ],
        );
      case _Step.select:
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const SectionLabel('Multiple accounts found'),
            ..._choices.map((c) => Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: MenuRow(
                    icon: PhosphorIconsRegular.user,
                    label: '${c['name'] ?? 'Account'}',
                    sub: [c['firmName'], c['email']].where((e) => e != null && '$e'.isNotEmpty).join(' · '),
                    onTap: _busy ? null : () => _sendOtp(user: c),
                  ),
                )),
            if (_error != null) _errorLine(),
          ],
        );
      case _Step.otp:
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            InfoBanner(icon: PhosphorIconsRegular.paperPlaneTilt, text: 'We sent a code to your WhatsApp${_maskedPhone != null ? ' ($_maskedPhone)' : ''}.'),
            const SizedBox(height: 16),
            ScField(label: 'OTP', controller: _otp, hint: '6-digit code'),
            if (_error != null) _errorLine(),
            const SizedBox(height: 18),
            ScButton(label: _busy ? 'Signing in…' : 'Sign in', expand: true, onTap: _busy ? null : _verify),
            const SizedBox(height: 9),
            ScButton(
              label: 'Resend OTP',
              kind: ScButtonKind.secondary,
              expand: true,
              onTap: _busy || _selectedUser == null ? null : () => _sendOtp(user: _selectedUser!),
            ),
          ],
        );
    }
  }

  Widget _errorLine() => Padding(
        padding: const EdgeInsets.only(top: 10),
        child: Row(
          children: [
            const Icon(PhosphorIconsRegular.warningCircle, size: 14, color: AppColors.dangerText),
            const SizedBox(width: 6),
            Expanded(child: Text(_error!, style: const TextStyle(fontSize: 12, color: AppColors.dangerText))),
          ],
        ),
      );
}
