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
  bool loading = false;
  List<dynamic>? choices;

  @override
  void initState() {
    super.initState();
    baseUrl.text = widget.api.baseUrl;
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
    } catch (e) {
      if (mounted) showSnack(context, e.toString(), error: true);
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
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
            const SizedBox(height: 14),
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
