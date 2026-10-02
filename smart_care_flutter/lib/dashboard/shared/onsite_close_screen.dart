import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/helpers.dart';
import '../../core/onsite_billing.dart';
import '../../core/onsite_doa.dart';
import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import 'onsite_warranty_screen.dart';
import 'photo_field.dart';

class _Damaged {
  final name = TextEditingController();
  final note = TextEditingController();
  void dispose() {
    name.dispose();
    note.dispose();
  }
}

/// The engineer closes the job: what was damaged and what was done, what the
/// customer owes (worked out from the office's approval or the warranty), how
/// they paid, and finally the customer's OTP. Pops `true` once closed.
///
/// When the office has approved a DOA the job is closed by the handover of the
/// new unit instead: nothing was repaired and nothing is charged, so only the
/// summary and the OTP are asked for.
class OnsiteCloseScreen extends StatefulWidget {
  const OnsiteCloseScreen({super.key, required this.job});
  final Map<String, dynamic> job;

  @override
  State<OnsiteCloseScreen> createState() => _OnsiteCloseScreenState();
}

class _OnsiteCloseScreenState extends State<OnsiteCloseScreen> {
  final _damaged = [_Damaged()];
  final _resolution = TextEditingController();
  final _replaced = TextEditingController();
  final _followUp = TextEditingController();
  bool _needsFollowUp = false;
  final _charge = TextEditingController();
  String _mode = 'cash';
  final _collected = TextEditingController();
  bool _collectedTouched = false;
  final _reference = TextEditingController();
  final _payNotes = TextEditingController();
  List<UploadedPhoto> _screenshot = [];
  final _otp = TextEditingController();
  bool _otpSent = false;
  bool _sendingOtp = false;
  bool _uploading = false;
  bool _closing = false;
  late final String? _role;

  @override
  void initState() {
    super.initState();
    _role = context.read<AppSession>().user?.role;
    _syncCollected(); // start from the full amount due
  }

  bool get _isEngineer => _role == 'engineer';

  /// The approved DOA being closed by this handover, if any.
  late final Map<String, dynamic>? _doa = '${widget.job['status']}' == 'doa' ? approvedDoaOf(widget.job) : null;
  bool get _doaMode => _doa != null;

  // Matches the website: only a firm admin closing from the office can skip the
  // customer OTP (`isFirmAdminOtpBypass` in onSiteRequest.service.ts). An
  // employee closing from the office still needs it, same as an engineer.
  bool get _canBypassOtp => _role == 'firmAdmin';

  @override
  void dispose() {
    for (final d in _damaged) {
      d.dispose();
    }
    for (final c in [_resolution, _replaced, _followUp, _charge, _collected, _reference, _payNotes, _otp]) {
      c.dispose();
    }
    super.dispose();
  }

  double get _chargeValue => double.tryParse(_charge.text.trim()) ?? 0;
  OnsiteBilling get _billing => computeBilling(widget.job, serviceCharge: _chargeValue);
  double? get _collectedValue => double.tryParse(_collected.text.trim());
  bool get _busy => _uploading || _closing || _sendingOtp;

  static String _money(double v) => formatRupees(v);
  static String _plain(double v) => v == v.roundToDouble() ? '${v.toInt()}' : v.toStringAsFixed(2);

  /// Keeps "amount collected" equal to the amount due until the engineer types their own.
  void _syncCollected() {
    if (!_collectedTouched) _collected.text = _plain(_billing.amountDue);
  }

  /// Everything except the OTP itself — shared by the normal close button (which
  /// still needs a real OTP even for a firm admin) and the bypass button below it.
  String? get _problemExcludingOtp {
    if (_doaMode) return _resolution.text.trim().length < 3 ? 'Describe what was done' : null;
    // Recording what was damaged is only mandatory for an engineer closing at the
    // site — office staff (who weren't there) can leave it blank, same as the
    // backend's `isEngineer && damagedItems.length === 0 && !faultyParts` check.
    if (_isEngineer && !_damaged.any((d) => d.name.text.trim().length >= 2)) return 'Record what was damaged';
    if (_damaged.any((d) => d.name.text.trim().isNotEmpty && d.name.text.trim().length < 2)) return 'Each damaged item needs a name';
    if (_resolution.text.trim().length < 3) return 'Describe what was done';
    final b = _billing;
    final pay = paymentProblem(amountDue: b.amountDue, mode: _mode, amountCollected: _collectedValue, notes: _payNotes.text, hasScreenshot: _screenshot.isNotEmpty);
    if (pay != null) return pay.replaceAll(RegExp(r'\.$'), '');
    return null;
  }

  String? get _problem {
    final base = _problemExcludingOtp;
    if (base != null) return base;
    if (!_otpSent) return 'Send the OTP to the customer';
    if (_otp.text.trim().length < 4) return "Enter the customer's OTP";
    return null;
  }

  Future<void> _sendOtp() async {
    final session = context.read<AppSession>();
    setState(() => _sendingOtp = true);
    try {
      await session.api.request('POST', '/api/on-site/requests/${recordId(widget.job)}/otp');
      session.showToast('OTP sent to the customer.');
      if (mounted) setState(() => _otpSent = true);
    } catch (e) {
      session.showToast(friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _sendingOtp = false);
    }
  }

  Future<void> _close({bool bypassOtp = false}) async {
    if (bypassOtp ? (_problemExcludingOtp != null || _busy) : (_problem != null || _busy)) return;
    final session = context.read<AppSession>();
    final b = _billing;
    setState(() => _closing = true);
    try {
      await session.api.request('POST', '/api/on-site/requests/${recordId(widget.job)}/close', body: _doaMode ? {
        'otp': bypassOtp ? '' : _otp.text.trim(),
        'resolutionSummary': _resolution.text.trim(),
        'followUpRequired': _needsFollowUp,
        'followUpNotes': _needsFollowUp ? _followUp.text.trim() : '',
      } : {
        'otp': bypassOtp ? '' : _otp.text.trim(),
        'damagedItems': [for (final d in _damaged) if (d.name.text.trim().isNotEmpty) {'name': d.name.text.trim(), 'note': d.note.text.trim()}],
        'resolutionSummary': _resolution.text.trim(),
        if (!b.fromParts && _replaced.text.trim().isNotEmpty) 'replacedParts': _replaced.text.trim(),
        'followUpRequired': _needsFollowUp,
        'followUpNotes': _needsFollowUp ? _followUp.text.trim() : '',
        if (!b.fromParts && b.warranty == 'out_of_warranty') 'serviceCharge': _chargeValue,
        if (b.amountDue > 0)
          'payment': {
            'mode': _mode,
            'amountCollected': _collectedValue,
            'reference': _reference.text.trim(),
            'notes': _payNotes.text.trim(),
            if (_mode == 'online' && _screenshot.isNotEmpty) 'screenshotUrl': _screenshot.first.url,
          },
      });
      session.showToast(_doaMode ? 'Replacement handed over. Job closed.' : 'Job closed.');
      if (mounted) Navigator.of(context).pop(true);
    } catch (e) {
      session.showToast(friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _closing = false);
    }
  }

  Future<void> _checkWarranty() async {
    final saved = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => OnsiteWarrantyScreen(job: widget.job)));
    // The job on this screen is out of date now; go back so it reloads, then close again.
    if (saved == true && mounted) Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    final customer = (widget.job['customerDetails'] as Map?) ?? {};
    final b = _billing;
    final problem = _problem;
    final balance = b.amountDue - (_collectedValue ?? 0);
    final doa = _doa;
    return Scaffold(
      appBar: AppHeader(title: _doaMode ? 'Hand over & close' : 'Close job', subtitle: '${widget.job['ticketId'] ?? ''} · ${customer['name'] ?? ''}'),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 28),
        children: [
          if (doa != null) ...[
            const SectionLabel('Replacement'),
            FactCard(rows: [
              FactRow(k: 'Hand over', v: doaReplacementLine(doa['replacement'] is Map ? Map<String, dynamic>.from(doa['replacement'] as Map) : null), width: 110),
              FactRow(k: 'Take back', v: [for (final v in ['${doa['faultySerialNumber'] ?? ''}', '${doa['productName'] ?? ''}']) if (v.trim().isNotEmpty) v].join(' · '), width: 110),
            ]),
            const SizedBox(height: 8),
            Text('Nothing is charged for a DOA replacement. Give the customer the new unit, take the faulty one back, then ask for their OTP.', style: TextStyle(fontSize: 12, height: 1.4, color: AppColors.textMuted(0.55))),
            const SizedBox(height: 18),
          ] else ...[
          const SectionLabel('What was damaged'),
          for (var i = 0; i < _damaged.length; i++) ...[
            _card(
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  ScField(label: 'Item ${i + 1}', controller: _damaged[i].name, hint: 'e.g. Compressor, PCB, fan motor', textCapitalization: TextCapitalization.sentences, onChanged: (_) => setState(() {})),
                  const SizedBox(height: 10),
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      Expanded(child: ScField(label: 'Note (optional)', controller: _damaged[i].note, hint: 'What was wrong with it')),
                      if (_damaged.length > 1) ...[
                        const SizedBox(width: 10),
                        GestureDetector(
                          onTap: () => setState(() => _damaged.removeAt(i).dispose()),
                          child: Container(width: 44, height: 44, decoration: BoxDecoration(borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral700)), child: const Icon(PhosphorIconsRegular.trash, size: 18)),
                        ),
                      ],
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(height: 10),
          ],
          if (_damaged.length < 20) ScButton(label: 'Add another item', icon: PhosphorIconsRegular.plus, kind: ScButtonKind.secondary, expand: true, onTap: () => setState(() => _damaged.add(_Damaged()))),
          const SizedBox(height: 18),
          ],
          const SectionLabel('What was done'),
          ScField(label: 'Summary', controller: _resolution, maxLines: 3, hint: _doaMode ? 'e.g. Unit beyond repair; new unit handed over' : 'What you repaired or replaced', onChanged: (_) => setState(() {})),
          if (_doaMode) ...[
          ] else if (!b.fromParts) ...[
            const SizedBox(height: 12),
            ScField(label: 'Parts replaced (optional)', controller: _replaced, hint: 'Comma separated'),
          ] else ...[
            const SizedBox(height: 12),
            InfoBanner(icon: PhosphorIconsRegular.package, text: 'Parts replaced: ${b.parts.map((p) => '${p.name}${p.quantity > 1 ? ' ×${p.quantity}' : ''}').join(', ')}'),
          ],
          const SizedBox(height: 12),
          Row(
            children: [
              const Expanded(child: Text('Follow-up visit needed', style: TextStyle(fontSize: 13.5))),
              Switch(value: _needsFollowUp, onChanged: _busy ? null : (v) => setState(() => _needsFollowUp = v)),
            ],
          ),
          if (_needsFollowUp) ScField(label: 'Follow-up notes', controller: _followUp, maxLines: 2),
          if (!_doaMode) ...[
          const SizedBox(height: 18),
          const SectionLabel('Charges'),
          ..._charges(b),
          ],
          if (!_doaMode && b.amountDue > 0) ...[
            const SizedBox(height: 18),
            const SectionLabel('Payment'),
            _card(
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('Amount due  ${_money(b.amountDue)}', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500)),
                  const SizedBox(height: 12),
                  FilterChips(options: kPaymentModes.keys.toList(), value: _mode, labelBuilder: (o) => kPaymentModes[o]!, onChanged: (v) => setState(() => _mode = v)),
                  const SizedBox(height: 12),
                  ScField(
                    label: 'Amount collected (₹)',
                    controller: _collected,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    onChanged: (_) => setState(() => _collectedTouched = true),
                  ),
                  if (balance > 0 && _collectedValue != null) ...[
                    const SizedBox(height: 8),
                    Text('${_money(balance)} still to be paid', style: const TextStyle(fontSize: 12.5, color: AppColors.accent)),
                    const SizedBox(height: 10),
                    ScField(label: "Why wasn't the full amount collected?", controller: _payNotes, maxLines: 2, onChanged: (_) => setState(() {})),
                  ],
                  const SizedBox(height: 12),
                  ScField(label: _mode == 'online' ? 'Transaction / UPI reference (optional)' : 'Receipt number (optional)', controller: _reference),
                ],
              ),
            ),
            if (_mode == 'online' && (_collectedValue ?? 0) > 0) ...[
              const SizedBox(height: 10),
              PhotoField(label: 'Payment screenshot', hint: 'Show the amount and the transaction in your account.', required: true, photos: _screenshot, onChanged: (l) => setState(() => _screenshot = l), onBusy: (b) => setState(() => _uploading = b)),
            ],
          ],
          const SizedBox(height: 18),
          const SectionLabel('Customer OTP'),
          _card(
            Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(_otpSent ? 'OTP sent to ${customer['phone'] ?? 'the customer'}. Ask them for it.' : 'Send the OTP to ${customer['phone'] ?? 'the customer'} once the work and payment are done.', style: TextStyle(fontSize: 12.5, height: 1.4, color: AppColors.textMuted(0.6))),
                const SizedBox(height: 10),
                ScButton(label: _sendingOtp ? 'Sending…' : (_otpSent ? 'Send again' : 'Send OTP to customer'), icon: PhosphorIconsRegular.paperPlaneTilt, kind: _otpSent ? ScButtonKind.secondary : ScButtonKind.primary, expand: true, onTap: _busy ? null : _sendOtp),
                if (_otpSent) ...[
                  const SizedBox(height: 12),
                  ScField(label: 'Customer OTP', controller: _otp, keyboardType: TextInputType.number, monospace: true, onChanged: (_) => setState(() {})),
                ],
              ],
            ),
          ),
          const SizedBox(height: 22),
          ScButton(label: _closing ? 'Closing…' : (problem ?? (_doaMode ? 'Hand over & close' : 'Close job')), icon: PhosphorIconsRegular.checkCircle, expand: true, onTap: problem == null && !_busy ? () => _close() : null),
          if (_canBypassOtp) ...[
            const SizedBox(height: 9),
            ScButton(
              label: 'Close directly, without OTP',
              icon: PhosphorIconsRegular.shieldWarning,
              kind: ScButtonKind.secondary,
              expand: true,
              onTap: _problemExcludingOtp == null && !_busy ? () => _close(bypassOtp: true) : null,
            ),
          ],
        ],
      ),
    );
  }

  List<Widget> _charges(OnsiteBilling b) {
    if (b.fromParts) {
      return [
        FactCard(rows: [
          FactRow(k: 'Part cost', v: _money(b.partsCost), width: 130),
          FactRow(k: 'Service charge', v: _money(b.serviceCharge), width: 130),
          FactRow(k: 'Collect from customer', v: _money(b.amountDue), width: 130),
        ]),
        const SizedBox(height: 8),
        Text(b.warranty == 'in_warranty' ? 'In warranty: the office covered the cost.' : 'Set by the office. You can\'t change it.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.55))),
      ];
    }
    if (b.warranty == null) {
      return [
        const InfoBanner(icon: PhosphorIconsRegular.info, text: 'No charge for this visit. To charge the customer, check the warranty first.'),
        const SizedBox(height: 10),
        ScButton(label: 'Check warranty', icon: PhosphorIconsRegular.shieldCheck, kind: ScButtonKind.secondary, expand: true, onTap: _busy ? null : _checkWarranty),
      ];
    }
    if (b.warranty == 'in_warranty') {
      return const [InfoBanner(icon: PhosphorIconsRegular.shieldCheck, text: 'In warranty: nothing to pay.')];
    }
    return [
      ScField(
        label: 'Service charge (₹)',
        controller: _charge,
        keyboardType: const TextInputType.numberWithOptions(decimal: true),
        hint: '0 if there is no charge',
        onChanged: (_) => setState(_syncCollected),
      ),
      const SizedBox(height: 6),
      Text('Out of warranty: the customer pays this charge.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.55))),
    ];
  }

  Widget _card(Widget child) => Container(
        padding: const EdgeInsets.all(13),
        decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
        child: child,
      );
}
