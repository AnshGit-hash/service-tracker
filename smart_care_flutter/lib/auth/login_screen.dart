part of '../main.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key, required this.api, required this.onLoggedIn});
  final ApiClient api;
  final Future<void> Function(String token, Map<String, dynamic> user)
  onLoggedIn;

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final identifier = TextEditingController();
  final password = TextEditingController();
  final baseUrl = TextEditingController();
  final forgotIdentifier = TextEditingController();
  final otpController = TextEditingController();
  final newPasswordController = TextEditingController();
  final confirmPasswordController = TextEditingController();

  bool loading = false;
  List<dynamic>? choices;

  bool forgotMode = false;
  String forgotStep = 'identifier'; // identifier | select | otp | success
  List<dynamic>? forgotChoices;
  Map<String, dynamic>? selectedResetUser;
  String maskedPhone = '';

  @override
  void initState() {
    super.initState();
    baseUrl.text = widget.api.baseUrl;
  }

  @override
  void dispose() {
    identifier.dispose();
    password.dispose();
    baseUrl.dispose();
    forgotIdentifier.dispose();
    otpController.dispose();
    newPasswordController.dispose();
    confirmPasswordController.dispose();
    super.dispose();
  }

  void _resetForgot() {
    setState(() {
      forgotMode = false;
      forgotStep = 'identifier';
      forgotChoices = null;
      selectedResetUser = null;
      maskedPhone = '';
      otpController.clear();
      newPasswordController.clear();
      confirmPasswordController.clear();
    });
  }

  Future<void> _login({String? selectedUserId}) async {
    setState(() => loading = true);
    try {
      widget.api.baseUrl = baseUrl.text.trim();
      final body = {
        'identifier': identifier.text.trim(),
        'password': password.text,
      };
      if (selectedUserId != null) {
        body['selectedUserId'] = selectedUserId;
      }
      final result = await widget.api.request(
        'POST',
        '/api/auth/login',
        body: body,
      );
      final data = result.data as Map<String, dynamic>;
      if (data['action'] == 'select_user') {
        setState(() => choices = data['choices'] as List<dynamic>);
        return;
      }
      await widget.onLoggedIn(
        data['token'] as String,
        data['user'] as Map<String, dynamic>,
      );
      if (!mounted) return;
      final user = data['user'] as Map<String, dynamic>;
      if (user['masterOverride'] == true) {
        final by = user['impersonatedBy'];
        final name = by is Map ? '${by['name'] ?? 'Master Admin'}' : 'Master Admin';
        showSnack(context, 'Logged in with master override ($name).');
      } else if (user['isGracePeriod'] == true) {
        showSnack(
          context,
          'Subscription grace period is active.',
          error: true,
        );
      }
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Future<void> _forgotLookup() async {
    setState(() => loading = true);
    try {
      widget.api.baseUrl = baseUrl.text.trim();
      final result = await widget.api.request(
        'POST',
        '/api/auth/forgot-password/lookup',
        body: {'identifier': forgotIdentifier.text.trim()},
      );
      final data = result.data as Map<String, dynamic>;
      if (data['action'] == 'select_user') {
        setState(() {
          forgotChoices = data['choices'] as List<dynamic>;
          forgotStep = 'select';
        });
      } else if (data['action'] == 'single_user' && data['user'] != null) {
        await _sendForgotOtp(Map<String, dynamic>.from(data['user'] as Map));
      }
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Future<void> _sendForgotOtp(Map<String, dynamic> user) async {
    setState(() => loading = true);
    try {
      widget.api.baseUrl = baseUrl.text.trim();
      final result = await widget.api.request(
        'POST',
        '/api/auth/forgot-password/send-otp',
        body: {
          'identifier': forgotIdentifier.text.trim().isNotEmpty
              ? forgotIdentifier.text.trim()
              : '${user['phone'] ?? ''}',
          'selectedUserId': '${user['id']}',
        },
      );
      final data = result.data as Map<String, dynamic>;
      if (data['action'] == 'select_user') {
        setState(() {
          forgotChoices = data['choices'] as List<dynamic>;
          forgotStep = 'select';
        });
        return;
      }
      setState(() {
        selectedResetUser = {
          ...user,
          'phone': data['phone'] ?? user['phone'],
        };
        maskedPhone = '${data['maskedPhone'] ?? '****'}';
        forgotStep = 'otp';
      });
      if (mounted) {
        showSnack(context, 'OTP sent to WhatsApp.');
      }
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Future<void> _forgotReset() async {
    if (selectedResetUser == null) return;
    if (newPasswordController.text != confirmPasswordController.text) {
      showSnack(context, 'Passwords do not match.', error: true);
      return;
    }
    if (newPasswordController.text.trim().length < 6) {
      showSnack(context, 'Password must be at least 6 characters.', error: true);
      return;
    }

    setState(() => loading = true);
    try {
      widget.api.baseUrl = baseUrl.text.trim();
      await widget.api.request(
        'POST',
        '/api/auth/forgot-password/reset',
        body: {
          'selectedUserId': '${selectedResetUser!['id']}',
          'phone': '${selectedResetUser!['phone']}',
          'otp': otpController.text.trim(),
          'newPassword': newPasswordController.text.trim(),
        },
      );
      setState(() => forgotStep = 'success');
      if (mounted) showSnack(context, 'Password updated successfully.');
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Widget _forgotUi() {
    if (forgotStep == 'select' && forgotChoices != null) {
      return Shell(
        child: CenterCard(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.groups, size: 42),
              const SizedBox(height: 12),
              const Text(
                'Select Account',
                style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 8),
              const Text(
                'Multiple accounts found. Choose which password to reset.',
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 18),
              ...forgotChoices!.map((choice) {
                final c = choice as Map<String, dynamic>;
                return Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: ListTile(
                    tileColor: panelSoft,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(8),
                    ),
                    title: Text('${c['name']}'),
                    subtitle: Text(
                      '${c['email'] ?? ''}\nFirm: ${c['firmName'] ?? '-'} · ${c['role'] ?? ''}',
                    ),
                    isThreeLine: true,
                    onTap: loading
                        ? null
                        : () => _sendForgotOtp(Map<String, dynamic>.from(c)),
                  ),
                );
              }),
              OutlinedButton(
                onPressed: () => setState(() {
                  forgotStep = 'identifier';
                  forgotChoices = null;
                }),
                child: const Text('Back'),
              ),
            ],
          ),
        ),
      );
    }

    if (forgotStep == 'otp' && selectedResetUser != null) {
      return Shell(
        child: CenterCard(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text(
                'Reset Password',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 8),
              Text(
                'OTP sent to WhatsApp ($maskedPhone) for ${selectedResetUser!['name']}',
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 18),
              TextField(
                controller: otpController,
                keyboardType: TextInputType.number,
                maxLength: 6,
                decoration: const InputDecoration(labelText: 'OTP'),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: newPasswordController,
                obscureText: true,
                decoration: const InputDecoration(labelText: 'New Password'),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: confirmPasswordController,
                obscureText: true,
                decoration: const InputDecoration(labelText: 'Confirm Password'),
              ),
              const SizedBox(height: 16),
              FilledButton(
                onPressed: loading ? null : _forgotReset,
                style: FilledButton.styleFrom(
                  backgroundColor: red,
                  minimumSize: const Size.fromHeight(48),
                ),
                child: loading
                    ? const CircularProgressIndicator()
                    : const Text('Update Password'),
              ),
              TextButton(
                onPressed: loading
                    ? null
                    : () => _sendForgotOtp(selectedResetUser!),
                child: const Text('Resend OTP'),
              ),
              TextButton(
                onPressed: loading ? null : _resetForgot,
                child: const Text('Back to Login'),
              ),
            ],
          ),
        ),
      );
    }

    if (forgotStep == 'success') {
      return Shell(
        child: CenterCard(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Icon(Icons.check_circle, size: 48, color: Colors.greenAccent),
              const SizedBox(height: 12),
              const Text(
                'Password Updated',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 8),
              const Text(
                'You can now sign in with your new password.',
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 18),
              FilledButton(
                onPressed: () {
                  password.clear();
                  _resetForgot();
                },
                style: FilledButton.styleFrom(
                  backgroundColor: red,
                  minimumSize: const Size.fromHeight(48),
                ),
                child: const Text('Back to Sign In'),
              ),
            ],
          ),
        ),
      );
    }

    return Shell(
      child: CenterCard(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text(
              'Forgot Password',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 8),
            const Text(
              'Enter your phone or email. We will send an OTP on WhatsApp.',
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 18),
            TextField(
              controller: forgotIdentifier,
              decoration: const InputDecoration(
                labelText: 'Phone or Email',
                hintText: '9876543210 or you@example.com',
              ),
            ),
            const SizedBox(height: 16),
            FilledButton(
              onPressed: loading ? null : _forgotLookup,
              style: FilledButton.styleFrom(
                backgroundColor: red,
                minimumSize: const Size.fromHeight(48),
              ),
              child: loading
                  ? const CircularProgressIndicator()
                  : const Text('Continue'),
            ),
            TextButton(
              onPressed: loading ? null : _resetForgot,
              child: const Text('Back to Login'),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (forgotMode) {
      return _forgotUi();
    }

    if (choices != null) {
      return Shell(
        child: CenterCard(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.groups, size: 42),
              const SizedBox(height: 12),
              const Text(
                'Select Your Account',
                style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800),
              ),
              const SizedBox(height: 8),
              const Text(
                'Multiple accounts were found for this phone number.',
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 18),
              ...choices!.map((choice) {
                final c = choice as Map<String, dynamic>;
                return Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: ListTile(
                    tileColor: panelSoft,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(8),
                    ),
                    title: Text('${c['name']}'),
                    subtitle: Text(
                      '${c['email'] ?? ''}\nFirm: ${c['firmName'] ?? '-'}',
                    ),
                    isThreeLine: true,
                    onTap: loading
                        ? null
                        : () => _login(selectedUserId: '${c['id']}'),
                  ),
                );
              }),
              OutlinedButton(
                onPressed: () => setState(() => choices = null),
                child: const Text('Back to login'),
              ),
            ],
          ),
        ),
      );
    }

    return Shell(
      child: CenterCard(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text(
              'SmartCare',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 26, fontWeight: FontWeight.w900),
            ),
            const SizedBox(height: 6),
            const Text(
              'Service Status Tracker - Sign in to your account',
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 24),
            TextField(
              controller: identifier,
              decoration: const InputDecoration(
                labelText: 'Username or Phone Number',
                hintText: 'ansh or 1234567890',
              ),
            ),
            const SizedBox(height: 14),
            TextField(
              controller: password,
              obscureText: true,
              decoration: const InputDecoration(labelText: 'Password'),
            ),
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(
                onPressed: () {
                  forgotIdentifier.text = identifier.text.trim();
                  setState(() {
                    forgotMode = true;
                    forgotStep = 'identifier';
                  });
                },
                child: const Text('Forgot password?'),
              ),
            ),
            ExpansionTile(
              tilePadding: EdgeInsets.zero,
              title: const Text('API server'),
              children: [
                TextField(
                  controller: baseUrl,
                  decoration: const InputDecoration(labelText: 'Base URL'),
                ),
                const SizedBox(height: 8),
                const Text(
                  'Default live server: https://smarttcare.com. Change this only for local testing.',
                  style: TextStyle(fontSize: 12, color: Colors.white60),
                ),
              ],
            ),
            const SizedBox(height: 14),
            FilledButton(
              onPressed: loading ? null : () => _login(),
              style: FilledButton.styleFrom(
                backgroundColor: red,
                minimumSize: const Size.fromHeight(48),
              ),
              child: loading
                  ? const CircularProgressIndicator()
                  : const Text('Sign In'),
            ),
            const SizedBox(height: 16),
            Wrap(
              alignment: WrapAlignment.center,
              spacing: 8,
              children: [
                TextButton.icon(
                  onPressed: () => push(context, TrackScreen(api: widget.api)),
                  icon: const Icon(Icons.search),
                  label: const Text('Track RMA'),
                ),
                TextButton.icon(
                  onPressed: () =>
                      push(context, RegisterScreen(api: widget.api)),
                  icon: const Icon(Icons.person_add),
                  label: const Text('Register'),
                ),
              ],
            ),
            const Divider(height: 30),
            const Text(
              'Having trouble logging in or subscription expired?',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 12, color: Colors.white60),
            ),
            const Text(
              '+91-9026154436  |  smartcare471@gmail.com',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 12, color: Colors.redAccent),
            ),
          ],
        ),
      ),
    );
  }
}
