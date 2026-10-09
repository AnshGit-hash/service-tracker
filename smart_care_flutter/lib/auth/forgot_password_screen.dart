import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/helpers.dart';
import '../core/session.dart';
import '../theme/app_theme.dart';
import '../theme/ph_icons.dart';
import '../widgets/common.dart';

enum _Step { identifier, select, otp, success }

/// Mirrors the 3-endpoint reset flow exactly: lookup → send-otp → reset.
/// See API_REFERENCE.md §1 "Forgot-password flow".
class ForgotPasswordScreen extends StatefulWidget {
  const ForgotPasswordScreen({super.key});
  @override
  State<ForgotPasswordScreen> createState() => _ForgotPasswordScreenState();
}

class _ForgotPasswordScreenState extends State<ForgotPasswordScreen> {
  _Step _step = _Step.identifier;
  final _identifier = TextEditingController();
  final _otp = TextEditingController();
  final _newPassword = TextEditingController();
  final _confirmPassword = TextEditingController();
  bool _busy = false;
  String? _error;
  List<Map<String, dynamic>> _choices = [];
  Map<String, dynamic>? _selectedUser;
  String? _maskedPhone;

  Future<void> _lookup() async {
    if (_identifier.text.trim().isEmpty) {
      setState(() => _error = 'Enter your email or phone.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    final api = context.read<AppSession>().api;
    try {
      final res = await api.request('POST', '/api/auth/forgot-password/lookup', body: {'identifier': _identifier.text.trim()});
      final data = res.data as Map<String, dynamic>;
      if (!mounted) return;
      if (data['action'] == 'select_user') {
        setState(() {
          _choices = (data['choices'] as List).cast<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
          _step = _Step.select;
        });
      } else {
        await _sendOtp(user: Map<String, dynamic>.from(data['user'] as Map));
      }
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _sendOtp({required Map<String, dynamic> user}) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    final api = context.read<AppSession>().api;
    try {
      final res = await api.request('POST', '/api/auth/forgot-password/send-otp', body: {
        'identifier': _identifier.text.trim(),
        'selectedUserId': '${user['id']}',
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
        _selectedUser = {...user, 'id': data['userId'] ?? user['id']};
        _maskedPhone = data['maskedPhone']?.toString();
        _step = _Step.otp;
      });
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _reset() async {
    if (_otp.text.trim().isEmpty) {
      setState(() => _error = 'Enter the OTP sent to your WhatsApp.');
      return;
    }
    if (_newPassword.text.length < 6) {
      setState(() => _error = 'Password must be at least 6 characters.');
      return;
    }
    if (_newPassword.text != _confirmPassword.text) {
      setState(() => _error = 'Passwords do not match.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    final api = context.read<AppSession>().api;
    try {
      await api.request('POST', '/api/auth/forgot-password/reset', body: {
        'selectedUserId': '${_selectedUser!['id']}',
        'otp': _otp.text.trim(),
        'newPassword': _newPassword.text,
      });
      if (mounted) setState(() => _step = _Step.success);
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: const AppHeader(title: 'Reset password'),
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
            Text('Enter your account email or phone number and we\'ll send a reset code to your WhatsApp.',
                style: TextStyle(fontSize: 13, color: AppColors.textMuted(0.6), height: 1.5)),
            const SizedBox(height: 18),
            ScField(label: 'Email or phone', controller: _identifier, hint: 'you@firm.in'),
            if (_error != null) _errorLine(),
            const SizedBox(height: 18),
            ScButton(label: _busy ? 'Checking…' : 'Continue', expand: true, onTap: _busy ? null : _lookup),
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
            const SizedBox(height: 12),
            ScField(label: 'New password', controller: _newPassword, obscure: true, hint: 'At least 6 characters'),
            const SizedBox(height: 12),
            ScField(label: 'Confirm new password', controller: _confirmPassword, obscure: true, hint: 'Re-enter password'),
            if (_error != null) _errorLine(),
            const SizedBox(height: 18),
            ScButton(label: _busy ? 'Resetting…' : 'Reset password', expand: true, onTap: _busy ? null : _reset),
            const SizedBox(height: 9),
            ScButton(
              label: 'Resend OTP',
              kind: ScButtonKind.secondary,
              expand: true,
              onTap: _busy || _selectedUser == null ? null : () => _sendOtp(user: _selectedUser!),
            ),
          ],
        );
      case _Step.success:
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const BrandMark(size: 44, radius: 10),
            const SizedBox(height: 14),
            const Text('Password updated', style: TextStyle(fontSize: 19, fontWeight: FontWeight.w500)),
            const SizedBox(height: 6),
            Text('You can now sign in with your new password.', style: TextStyle(fontSize: 13, color: AppColors.textMuted(0.6))),
            const SizedBox(height: 18),
            ScButton(label: 'Back to sign in', expand: true, onTap: () => Navigator.of(context).pop()),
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
