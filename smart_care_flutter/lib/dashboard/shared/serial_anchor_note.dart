import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../../core/helpers.dart';
import '../../core/serial_anchor.dart';
import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/sheet_scaffold.dart';

/// What to tell the person about the purchase date of the serial they typed: where a locked date comes
/// from, that a missing one must be entered, and the unit chain. Shows nothing when the firm's anchor
/// is off or only watching (`shadow`), or for placeholder serials, so those screens look as before.
///
/// A firm admin also gets "Correct purchase date" when the server says [SerialAnchor.canCorrect].
class SerialAnchorNote extends StatelessWidget {
  const SerialAnchorNote({super.key, required this.anchor, this.onCorrected});
  final SerialAnchor? anchor;

  /// Called with the fresh anchor after a correction was saved.
  final ValueChanged<SerialAnchor>? onCorrected;

  @override
  Widget build(BuildContext context) {
    final a = anchor;
    if (a == null || !a.enforced || a.state == 'placeholder' || a.state == 'collision') return const SizedBox.shrink();
    final muted = TextStyle(fontSize: 11.5, height: 1.4, color: AppColors.textMuted(0.6));
    final lines = <Widget>[];
    if (a.readOnly) {
      lines.add(Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Padding(padding: EdgeInsets.only(top: 1), child: Icon(PhosphorIconsRegular.lockSimple, size: 13, color: AppColors.accent)),
        const SizedBox(width: 5),
        Expanded(
          child: Text(
            'Locked: ${a.originCaption.isEmpty ? "this serial already has a purchase date" : a.originCaption}. It is used on every visit for this serial.',
            style: const TextStyle(fontSize: 11.5, height: 1.4, color: AppColors.accent),
          ),
        ),
      ]));
    } else if (a.editableAnchored) {
      lines.add(Text(
        '${a.originCaption.isEmpty ? "This serial's purchase date" : a.originCaption}. You can still fix it here because this is the only job for this serial; the change applies to every later visit.',
        style: muted,
      ));
    } else if (a.requiresDate) {
      lines.add(Text(
        'Required. This becomes the purchase date for every later visit of this serial, so check the invoice. There is no "unknown" option.',
        style: muted,
      ));
    }
    if (a.chainText.isNotEmpty) {
      lines.add(Padding(padding: const EdgeInsets.only(top: 3), child: Text('Units: ${a.chainText}', style: muted)));
    }
    if (a.canReviewGrandfathered) {
      lines.add(Align(
        alignment: Alignment.centerLeft,
        child: TextButton(
          key: const ValueKey('anchor-keep-longer-cover'),
          onPressed: () async {
            final fresh = await reviewGrandfathered(context, a);
            if (fresh != null) onCorrected?.call(fresh);
          },
          style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap),
          child: const Text('Keep longer cover', style: TextStyle(fontSize: 11.5)),
        ),
      ));
    }
    if (a.canCorrect) {
      lines.add(Align(
        alignment: Alignment.centerLeft,
        child: TextButton(
          onPressed: () async {
            final fresh = await showSerialAnchorCorrection(context, a);
            if (fresh != null) onCorrected?.call(fresh);
          },
          style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap),
          child: const Text('Correct purchase date', style: TextStyle(fontSize: 11.5)),
        ),
      ));
    }
    if (lines.isEmpty) return const SizedBox.shrink();
    return Padding(padding: const EdgeInsets.only(top: 5), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: lines));
  }
}

/// "Keep longer cover": records that a firm admin reviewed a grandfathered serial. No date changes.
/// Resolves to the fresh anchor, or null when it failed (a toast says why).
Future<SerialAnchor?> reviewGrandfathered(BuildContext context, SerialAnchor anchor) async {
  final session = context.read<AppSession>();
  final serial = anchor.correctOn.isNotEmpty ? anchor.correctOn : anchor.serial;
  try {
    final res = await session.api.request('POST', '/api/firm-admin/serial-anchors/grandfathered/review', body: {
      'serial': serial,
      if (anchor.version != null) 'expectedVersion': anchor.version,
    });
    final data = res.data;
    final raw = data is Map ? (data['anchor'] ?? data) : null;
    final fresh = SerialAnchor.fromJson(raw);
    session.showToast('Longer cover kept.');
    // If the reply carried no usable view, keep what we had but mark the block reviewed so the button goes.
    if (fresh.serial.isEmpty && fresh.state == 'none') {
      final g = anchor.grandfathered;
      return SerialAnchor(
        serial: anchor.serial, mode: anchor.mode, state: anchor.state, kind: anchor.kind, purchaseDate: anchor.purchaseDate, locked: anchor.locked,
        lockedReason: anchor.lockedReason, label: anchor.label, origin: anchor.origin, rootSerial: anchor.rootSerial,
        rootFirstRegisteredOn: anchor.rootFirstRegisteredOn, rootFirstJobCode: anchor.rootFirstJobCode, chain: anchor.chain,
        canEditOnThisJob: anchor.canEditOnThisJob, canCorrect: anchor.canCorrect, correctOn: anchor.correctOn, version: anchor.version,
        registeredFor: anchor.registeredFor,
        grandfathered: g == null
            ? null
            : GrandfatheredInfo(
                firstRegistrationDate: g.firstRegistrationDate, keptDate: g.keptDate, keptCoveredThrough: g.keptCoveredThrough,
                monthsLost: g.monthsLost, firstJobCode: g.firstJobCode, keptJobCode: g.keptJobCode, reviewed: true),
      );
    }
    return fresh;
  } catch (e) {
    session.showToast(friendlyError(e), error: true);
    return null;
  }
}

/// Opens the firm-admin correction sheet for [anchor]; resolves to the new anchor once saved, else null.
Future<SerialAnchor?> showSerialAnchorCorrection(BuildContext context, SerialAnchor anchor) {
  final serial = anchor.correctOn.isNotEmpty ? anchor.correctOn : anchor.serial;
  return showScSheet<SerialAnchor>(
    context,
    title: 'Correct purchase date',
    subtitle: serial,
    child: _CorrectionForm(anchor: anchor, serial: serial),
  );
}

/// Checks the correction form the way the server will; returns words for the problem, or null when fine.
String? correctionProblem(String date, String reason, {DateTime? now}) {
  final m = RegExp(r'^(\d{4})-(\d{2})-(\d{2})$').firstMatch(date.trim());
  final parsed = m == null ? null : DateTime.tryParse(date.trim());
  if (m == null || parsed == null || parsed.day != int.parse(m.group(3)!) || parsed.month != int.parse(m.group(2)!)) {
    return 'Enter the purchase date as YYYY-MM-DD.';
  }
  final today = now ?? istToday();
  if (parsed.year < 2000) return 'The purchase date cannot be before 1 Jan 2000.';
  if (DateTime.utc(parsed.year, parsed.month, parsed.day).isAfter(DateTime.utc(today.year, today.month, today.day))) return "The purchase date can't be in the future.";
  final len = reason.trim().length;
  if (len < 10 || len > 300) return 'Write a reason of 10 to 300 characters (now $len).';
  return null;
}

class _CorrectionForm extends StatefulWidget {
  const _CorrectionForm({required this.anchor, required this.serial});
  final SerialAnchor anchor;
  final String serial;

  @override
  State<_CorrectionForm> createState() => _CorrectionFormState();
}

class _CorrectionFormState extends State<_CorrectionForm> {
  late final _date = TextEditingController(text: widget.anchor.purchaseDate == null ? '' : DateFormat('yyyy-MM-dd').format(widget.anchor.purchaseDate!));
  final _reason = TextEditingController();
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _date.dispose();
    _reason.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final problem = correctionProblem(_date.text, _reason.text);
    if (problem != null) {
      setState(() => _error = problem);
      return;
    }
    final session = context.read<AppSession>();
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final res = await session.api.request('POST', '/api/firm-admin/serial-anchors/correct', body: {
        'serial': widget.serial,
        'purchaseDate': _date.text.trim(),
        'reason': _reason.text.trim(),
        if (widget.anchor.version != null) 'expectedVersion': widget.anchor.version,
      });
      final data = res.data;
      final fresh = SerialAnchor.fromJson(data is Map ? data['anchor'] : null);
      final affected = data is Map && data['correction'] is Map ? ((data['correction'] as Map)['affectedSerials'] as List? ?? const []).length : 0;
      session.showToast(affected > 1 ? 'Purchase date corrected for $affected units.' : 'Purchase date corrected.');
      if (mounted) Navigator.of(context).pop(fresh);
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final chain = widget.anchor.chainText;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'This changes the purchase date for this serial and every unit that replaced it. Open jobs take the new date; closed jobs keep theirs. The change is recorded with your reason.${chain.isEmpty ? '' : '\nUnits: $chain'}',
          style: TextStyle(fontSize: 12, height: 1.45, color: AppColors.textMuted(0.65)),
        ),
        const SizedBox(height: 12),
        ScField(label: 'New purchase date', controller: _date, hint: 'YYYY-MM-DD', keyboardType: TextInputType.datetime),
        const SizedBox(height: 10),
        ScField(label: 'Reason (10 to 300 characters)', controller: _reason, maxLines: 3),
        if (_error != null) ...[
          const SizedBox(height: 10),
          Text(_error!, key: const ValueKey('anchor-correct-error'), style: const TextStyle(fontSize: 12.5, color: AppColors.dangerText)),
        ],
        const SizedBox(height: 14),
        ScButton(label: _saving ? 'Saving…' : 'Save correction', icon: PhosphorIconsRegular.check, expand: true, onTap: _saving ? null : _save),
      ],
    );
  }
}
