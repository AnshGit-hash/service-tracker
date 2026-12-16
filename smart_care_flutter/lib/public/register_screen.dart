import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/session.dart';
import '../theme/app_theme.dart';
import '../theme/ph_icons.dart';
import '../widgets/common.dart';
import '../core/helpers.dart';
import '../core/store_policy.dart';

enum _RegRole { customer, firmAdmin, serviceCenter }

class RegisterScreen extends StatefulWidget {
  const RegisterScreen({super.key});
  @override
  State<RegisterScreen> createState() => _RegisterScreenState();
}

class _RegisterScreenState extends State<RegisterScreen> {
  _RegRole _role = _RegRole.customer;

  // Customer fields
  final _name = TextEditingController();
  final _email = TextEditingController();
  final _phone = TextEditingController();
  final _password = TextEditingController();
  final _otp = TextEditingController();
  bool _otpSent = false;

  // Firm / service-center fields
  final _firmName = TextEditingController();
  final _address = TextEditingController();
  final _website = TextEditingController();
  final _adminName = TextEditingController();
  final _adminEmail = TextEditingController();
  final _adminPhone = TextEditingController();

  bool _busy = false;
  String? _error;
  bool _submitted = false;

  Future<void> _sendOtp() async {
    if (_phone.text.trim().isEmpty) {
      setState(() => _error = 'Enter your phone number first.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    final api = context.read<AppSession>().api;
    try {
      await api.request('POST', '/api/auth/send-otp', body: {'phone': _phone.text.trim()});
      if (!mounted) return;
      setState(() => _otpSent = true);
      if (mounted) context.read<AppSession>().showToast('OTP sent to your WhatsApp.');
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _submitCustomer() async {
    if (_name.text.trim().isEmpty || _email.text.trim().isEmpty || _phone.text.trim().isEmpty || _password.text.length < 6 || _otp.text.trim().isEmpty) {
      setState(() => _error = 'Fill every field (password at least 6 characters) and verify your phone.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    final api = context.read<AppSession>().api;
    try {
      await api.request('POST', '/api/auth/register', body: {
        'role': 'customer',
        'name': _name.text.trim(),
        'email': _email.text.trim(),
        'phone': _phone.text.trim(),
        'password': _password.text,
        'otp': _otp.text.trim(),
      });
      if (!mounted) return;
      setState(() => _submitted = true);
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _submitInquiry() async {
    if (_firmName.text.trim().isEmpty || _adminName.text.trim().isEmpty || _adminEmail.text.trim().isEmpty || _adminPhone.text.trim().isEmpty) {
      setState(() => _error = 'Firm name, admin name, email and phone are required.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    final api = context.read<AppSession>().api;
    final roleStr = _role == _RegRole.firmAdmin ? 'firmAdmin' : 'service-center';
    try {
      await api.request('POST', '/api/public/inquiries', body: {
        'type': 'registration_request',
        'role': roleStr,
        'name': _adminName.text.trim(),
        'email': _adminEmail.text.trim(),
        'phone': _adminPhone.text.trim(),
        'adminName': _adminName.text.trim(),
        'adminEmail': _adminEmail.text.trim(),
        'adminPhone': _adminPhone.text.trim(),
        'firmName': _firmName.text.trim(),
        'address': _address.text.trim(),
        'website': _website.text.trim(),
      });
      if (!mounted) return;
      setState(() => _submitted = true);
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: const AppHeader(title: 'Create an account'),
      body: Padding(
        padding: const EdgeInsets.fromLTRB(20, 4, 20, 24),
        child: SingleChildScrollView(
          child: _submitted ? _successCard() : _form(),
        ),
      ),
    );
  }

  Widget _successCard() {
    final isCustomer = _role == _RegRole.customer;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const BrandMark(size: 44, radius: 10),
        const SizedBox(height: 14),
        Text(isCustomer ? 'Account created' : 'Request submitted', style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w500)),
        const SizedBox(height: 6),
        Text(
          isCustomer
              ? 'Your customer account is ready. Sign in with your new password.'
              : "We've received your registration request. A SmartCare admin will review it and reach out to activate your account.",
          style: TextStyle(fontSize: 13, color: AppColors.textMuted(0.6), height: 1.5),
        ),
        const SizedBox(height: 18),
        ScButton(label: 'Back to sign in', expand: true, onTap: () => Navigator.of(context).pop()),
      ],
    );
  }

  Widget _form() {
    final session = context.watch<AppSession>();
    // A lifetime firm's server: only customer sign-up, and only when its license has the customer portal.
    // (Firms and service centres are never registered through a single-firm server.)
    if (session.isSingleFirm && !session.customerSignupOpen) {
      return InfoBanner(icon: PhosphorIconsRegular.lockSimple, text: 'Sign-up is not open for ${session.server!.firmName}. Ask the company for an account.');
    }
    final customerOnly = session.isSingleFirm;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // iOS: customer sign-up only (App Store guideline 3.1.1) — firms and
        // service centres are onboarded outside the app and just sign in.
        if (!hideBusinessSubscriptionUi && !customerOnly) ...[
          const SectionLabel('I am a'),
          Row(
            children: [
              Expanded(child: RadioRow(label: 'Customer', selected: _role == _RegRole.customer, onTap: () => setState(() => _role = _RegRole.customer))),
            ],
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(child: RadioRow(label: 'Distributor / Firm', selected: _role == _RegRole.firmAdmin, onTap: () => setState(() => _role = _RegRole.firmAdmin))),
            ],
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(child: RadioRow(label: 'Service centre', selected: _role == _RegRole.serviceCenter, onTap: () => setState(() => _role = _RegRole.serviceCenter))),
            ],
          ),
          const SizedBox(height: 20),
        ],
        if (customerOnly || _role == _RegRole.customer) _customerFields() else _orgFields(),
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
        const SizedBox(height: 18),
        ScButton(
          label: _busy ? 'Submitting…' : (_role == _RegRole.customer ? 'Create account' : 'Submit request'),
          expand: true,
          onTap: _busy ? null : (_role == _RegRole.customer ? _submitCustomer : _submitInquiry),
        ),
      ],
    );
  }

  Widget _customerFields() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ScField(label: 'Full name', controller: _name, hint: 'Your name'),
        const SizedBox(height: 12),
        ScField(label: 'Email', controller: _email, hint: 'you@example.com'),
        const SizedBox(height: 12),
        Row(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            Expanded(child: ScField(label: 'Phone', controller: _phone, hint: '9876543210')),
            const SizedBox(width: 9),
            ScButton(label: _otpSent ? 'Resend' : 'Verify', kind: ScButtonKind.secondary, dense: true, onTap: _busy ? null : _sendOtp),
          ],
        ),
        if (_otpSent) ...[
          const SizedBox(height: 12),
          ScField(label: 'OTP', controller: _otp, hint: '6-digit code from WhatsApp'),
        ],
        const SizedBox(height: 12),
        ScField(label: 'Password', controller: _password, obscure: true, hint: 'At least 6 characters'),
      ],
    );
  }

  Widget _orgFields() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ScField(label: _role == _RegRole.firmAdmin ? 'Firm name' : 'Service centre name', controller: _firmName, hint: 'Business name'),
        const SizedBox(height: 12),
        ScField(label: 'Address', controller: _address, hint: 'Business address'),
        const SizedBox(height: 12),
        ScField(label: 'Website (optional)', controller: _website, hint: 'https://'),
        const SizedBox(height: 16),
        const SectionLabel('Admin contact'),
        ScField(label: 'Admin name', controller: _adminName, hint: 'Owner / admin name'),
        const SizedBox(height: 12),
        ScField(label: 'Admin email', controller: _adminEmail, hint: 'admin@example.com'),
        const SizedBox(height: 12),
        ScField(label: 'Admin phone', controller: _adminPhone, hint: '9876543210'),
        const SizedBox(height: 12),
        InfoBanner(icon: PhosphorIconsRegular.clockCountdown, text: 'This submits a registration request. A SmartCare admin reviews and approves it before your account is created.'),
      ],
    );
  }
}
