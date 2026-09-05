part of '../main.dart';

class RegisterScreen extends StatefulWidget {
  const RegisterScreen({super.key, required this.api});
  final ApiClient api;

  @override
  State<RegisterScreen> createState() => _RegisterScreenState();
}

class _RegisterScreenState extends State<RegisterScreen> {
  final fields = <String, TextEditingController>{
    for (final k in [
      'name',
      'email',
      'phone',
      'password',
      'otp',
      'firmName',
      'address',
      'website',
      'adminName',
      'adminEmail',
      'adminPhone',
    ])
      k: TextEditingController(),
  };
  String role = 'customer';
  bool otpSent = false;
  bool loading = false;

  Future<void> _sendOtp() async {
    try {
      await widget.api.request(
        'POST',
        '/api/auth/send-otp',
        body: {'phone': fields['phone']!.text.trim()},
      );
      setState(() => otpSent = true);
      if (mounted) showSnack(context, 'OTP sent on WhatsApp.');
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    }
  }

  Future<void> _submit() async {
    setState(() => loading = true);
    try {
      if (role == 'customer') {
        await widget.api.request(
          'POST',
          '/api/auth/register',
          body: {
            'role': role,
            'name': fields['name']!.text,
            'email': fields['email']!.text,
            'phone': fields['phone']!.text,
            'password': fields['password']!.text,
            'otp': fields['otp']!.text,
          },
        );
      } else {
        await widget.api.request(
          'POST',
          '/api/public/inquiries',
          body: {
            'type': 'registration_request',
            'role': role,
            'name': fields['adminName']!.text,
            'email': fields['adminEmail']!.text,
            'phone': fields['adminPhone']!.text,
            'adminName': fields['adminName']!.text,
            'adminEmail': fields['adminEmail']!.text,
            'adminPhone': fields['adminPhone']!.text,
            'firmName': fields['firmName']!.text,
            'address': fields['address']!.text,
            'website': fields['website']!.text,
          },
        );
      }
      if (mounted) {
        showSnack(
          context,
          role == 'customer'
              ? 'Registration successful.'
              : 'Registration request submitted.',
        );
        Navigator.pop(context);
      }
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final isCustomer = role == 'customer';
    return Scaffold(
      appBar: AppBar(
        title: Text(
          isCustomer ? 'Create Customer Account' : 'Partner with SmartCare',
        ),
      ),
      body: Shell(
        child: CenterCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              SegmentedButton<String>(
                segments: const [
                  ButtonSegment(
                    value: 'customer',
                    label: Text('Customer'),
                    icon: Icon(Icons.person),
                  ),
                  ButtonSegment(
                    value: 'firmAdmin',
                    label: Text('Distributor'),
                    icon: Icon(Icons.business),
                  ),
                  ButtonSegment(
                    value: 'service-center',
                    label: Text('Service Center'),
                    icon: Icon(Icons.handyman),
                  ),
                ],
                selected: {role},
                onSelectionChanged: (v) => setState(() {
                  role = v.first;
                  otpSent = false;
                }),
              ),
              const SizedBox(height: 16),
              if (isCustomer) ...[
                appField(fields['name']!, 'Full Name'),
                appField(fields['email']!, 'Email'),
                Row(
                  children: [
                    Expanded(
                      child: appField(
                        fields['phone']!,
                        'Phone Number',
                        enabled: !otpSent,
                      ),
                    ),
                    const SizedBox(width: 8),
                    FilledButton(
                      onPressed: otpSent ? null : _sendOtp,
                      child: Text(otpSent ? 'Verified' : 'Verify'),
                    ),
                  ],
                ),
                if (otpSent) appField(fields['otp']!, 'Verification Code'),
                appField(fields['password']!, 'Password', obscure: true),
              ] else ...[
                appField(
                  fields['firmName']!,
                  role == 'firmAdmin' ? 'Firm Name' : 'Service Center Name',
                ),
                appField(fields['address']!, 'Address'),
                appField(fields['website']!, 'Website'),
                appField(fields['adminName']!, 'Admin Full Name'),
                appField(fields['adminEmail']!, 'Admin Email'),
                appField(fields['adminPhone']!, 'Admin Phone Number'),
              ],
              const SizedBox(height: 12),
              FilledButton(
                onPressed: loading ? null : _submit,
                style: FilledButton.styleFrom(
                  backgroundColor: red,
                  minimumSize: const Size.fromHeight(48),
                ),
                child: loading
                    ? const CircularProgressIndicator()
                    : Text(isCustomer ? 'Register' : 'Request Registration'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

Widget appField(
  TextEditingController controller,
  String label, {
  bool obscure = false,
  bool enabled = true,
}) {
  return Padding(
    padding: const EdgeInsets.only(bottom: 10),
    child: TextField(
      controller: controller,
      obscureText: obscure,
      enabled: enabled,
      decoration: InputDecoration(labelText: label),
    ),
  );
}
