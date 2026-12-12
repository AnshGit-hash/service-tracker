import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/server_connect.dart';
import '../core/session.dart';
import '../theme/app_theme.dart';
import '../theme/ph_icons.dart';
import '../widgets/common.dart';
import '../widgets/scan_screen.dart';

/// The firm's logo from `/api/instance`, or the SmartCare mark when there is none (or it cannot load).
class CompanyMark extends StatelessWidget {
  const CompanyMark({super.key, required this.logoUrl, this.name, this.size = 56});
  final String? logoUrl;

  /// Shown as initials when there is no (trusted) logo.
  final String? name;
  final double size;

  @override
  Widget build(BuildContext context) {
    final url = logoUrl;
    if (url == null) return _fallback();
    return ClipRRect(
      borderRadius: BorderRadius.circular(12),
      child: Image.network(
        url,
        width: size,
        height: size,
        fit: BoxFit.contain,
        errorBuilder: (_, _, _) => _fallback(),
      ),
    );
  }

  Widget _fallback() {
    final n = (name ?? '').trim();
    if (n.isEmpty) return BrandMark(size: size);
    final parts = n.split(RegExp(r'\s+'));
    final initials = (parts.first[0] + (parts.length > 1 ? parts.last[0] : '')).toUpperCase();
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(borderRadius: BorderRadius.circular(12), border: Border.all(color: AppColors.accent, width: 1.5)),
      alignment: Alignment.center,
      child: Text(initials, style: TextStyle(fontSize: size * 0.36, fontWeight: FontWeight.w500, color: AppColors.accent400)),
    );
  }
}

/// "Connect to your company" (US-020): scan the company QR code, type the company code, or type
/// the web address. Whatever the route, the server's instance certificate is verified before it
/// is offered for connecting, and only then does the firm-branded sign-in appear.
class ConnectScreen extends StatefulWidget {
  const ConnectScreen({super.key});
  @override
  State<ConnectScreen> createState() => _ConnectScreenState();
}

class _ConnectScreenState extends State<ConnectScreen> {
  final _code = TextEditingController();
  final _address = TextEditingController();
  bool _busy = false;
  String? _error;
  ConnectedServer? _found;

  @override
  void dispose() {
    _code.dispose();
    _address.dispose();
    super.dispose();
  }

  /// Runs [resolve] (which yields a server origin), verifies it and shows the confirmation card.
  Future<void> _run(Future<String> Function(ServerConnector c) resolve) async {
    final session = context.read<AppSession>();
    setState(() {
      _busy = true;
      _error = null;
      _found = null;
    });
    try {
      final origin = await resolve(session.connector);
      if (isDefaultOrigin(origin)) {
        // The standard SmartCare service needs no company connection.
        if (session.server != null) await session.switchCompany();
        if (!mounted) return;
        session.showToast('Using the standard SmartCare service.');
        Navigator.of(context).pop();
        return;
      }
      final server = await session.connector.connect(origin);
      if (!mounted) return;
      setState(() => _found = server);
    } on ServerConnectException catch (e) {
      if (!mounted) return;
      setState(() => _error = e.message);
    } catch (_) {
      if (!mounted) return;
      setState(() => _error = "Couldn't connect. Check the details and your connection.");
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _scan() async {
    final text = await scanCode(context, title: 'Scan company code', hint: 'Scan the QR code shown on your admin page on the web.');
    if (text == null || !mounted) return;
    await _run((_) async => parseConnectQr(text).origin);
  }

  Future<void> _confirm() async {
    final server = _found;
    if (server == null) return;
    final session = context.read<AppSession>();
    final lost = await session.unsentLostByConnecting(server);
    if (lost > 0) {
      if (!mounted) return;
      final from = session.server?.firmName ?? 'SmartCare';
      final go = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          backgroundColor: AppColors.surface,
          title: Text('$lost unsent change${lost == 1 ? '' : 's'}'),
          content: Text('You have $lost unsent change${lost == 1 ? '' : 's'} for $from. Connecting to ${server.firmName} will discard ${lost == 1 ? 'it' : 'them'}. Go back and sync first, or continue.'),
          actions: [
            TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('Cancel')),
            TextButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('Continue', style: TextStyle(color: AppColors.dangerText))),
          ],
        ),
      );
      if (go != true) return;
    }
    await session.connectServer(server);
    if (mounted) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final found = _found;
    return Scaffold(
      appBar: const AppHeader(title: 'Connect to your company', subtitle: 'Use your firm\'s own SmartCare'),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: EdgeInsets.fromLTRB(20, 4, 20, 24 + MediaQuery.of(context).viewInsets.bottom),
          child: found != null ? _confirmCard(found) : _routes(),
        ),
      ),
    );
  }

  Widget _routes() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          "Your administrator can show a QR code or give you a company code. If you don't have a company server, go back and sign in as usual.",
          style: TextStyle(fontSize: 13, color: AppColors.textMuted(0.6), height: 1.5),
        ),
        const SizedBox(height: 18),
        ScButton(label: 'Scan QR code', icon: PhosphorIconsRegular.qrCode, expand: true, onTap: _busy ? null : _scan),
        const SizedBox(height: 22),
        const FadeRule(alpha: 0.16),
        const SizedBox(height: 16),
        ScField(label: 'Company code', controller: _code, hint: 'e.g. ACME7Q', textCapitalization: TextCapitalization.characters),
        const SizedBox(height: 9),
        ScButton(
          label: 'Find company',
          kind: ScButtonKind.secondary,
          expand: true,
          onTap: _busy ? null : () => _run((c) => c.resolveCode(_code.text)),
        ),
        const SizedBox(height: 22),
        ScField(label: 'Or the web address', controller: _address, hint: 'service.yourfirm.com', keyboardType: TextInputType.url),
        const SizedBox(height: 9),
        ScButton(
          label: 'Connect',
          kind: ScButtonKind.secondary,
          expand: true,
          onTap: _busy ? null : () => _run((_) async => normalizeServerInput(_address.text)),
        ),
        if (_busy) ...[
          const SizedBox(height: 16),
          const LinearProgressIndicator(),
          const SizedBox(height: 6),
          Text('Checking the server…', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.55))),
        ],
        if (_error != null) ...[
          const SizedBox(height: 14),
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Padding(padding: EdgeInsets.only(top: 1), child: Icon(PhosphorIconsRegular.warningCircle, size: 14, color: AppColors.dangerText)),
              const SizedBox(width: 6),
              Expanded(child: Text(_error!, style: const TextStyle(fontSize: 12.5, color: AppColors.dangerText, height: 1.4))),
            ],
          ),
        ],
      ],
    );
  }

  Widget _confirmCard(ConnectedServer s) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SizedBox(height: 8),
        CompanyMark(logoUrl: s.logoUrl, name: s.firmName, size: 64),
        const SizedBox(height: 14),
        Text(s.firmName, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w500, letterSpacing: -0.2)),
        const SizedBox(height: 4),
        Text(s.host, style: TextStyle(fontSize: 13, color: AppColors.textMuted(0.6))),
        const SizedBox(height: 14),
        const InfoBanner(icon: PhosphorIconsRegular.shieldCheck, text: 'Verified as a genuine SmartCare server. Connect, then sign in with your account for this company.'),
        const SizedBox(height: 18),
        ScButton(label: 'Connect to ${s.firmName}', expand: true, onTap: _confirm),
        const SizedBox(height: 9),
        ScButton(label: 'Cancel', kind: ScButtonKind.secondary, expand: true, onTap: () => setState(() => _found = null)),
      ],
    );
  }
}
