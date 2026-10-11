import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../core/helpers.dart';
import '../../core/serial_anchor.dart';
import '../../core/serial_history.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';

final _dayFmt = DateFormat('d MMM yyyy');

/// A timestamp as the local calendar day.
String _stamp(dynamic v) {
  final d = DateTime.tryParse('${v ?? ''}');
  return d == null ? '—' : _dayFmt.format(d.toLocal());
}

/// A stored purchase date (UTC midnight) as the same calendar day, whatever the phone's time zone.
String _purchaseDay(dynamic v) {
  final d = dayOf(v);
  return d == null ? '—' : _dayFmt.format(d);
}

/// Earlier RMA and on-site jobs for the serial number being typed, and whether
/// it is a replacement unit whose warranty carries over. Shown under the serial
/// field while a call is being logged.
class SerialHistoryPanel extends StatelessWidget {
  const SerialHistoryPanel({super.key, required this.history, required this.loading, required this.phoneGiven, this.anchor});

  /// Null until the first lookup for the serial has come back.
  final SerialHistory? history;
  final bool loading;

  /// Whether a valid customer phone is typed; the carry-over depends on who is asking.
  final bool phoneGiven;

  /// The serial's purchase-date anchor: where its date comes from and the chain of units. Null when off/unknown.
  final SerialAnchor? anchor;

  @override
  Widget build(BuildContext context) {
    final h = history;
    final muted = TextStyle(fontSize: 12, color: AppColors.textMuted(0.55));
    if (h == null) {
      if (!loading) return const SizedBox.shrink();
      return Padding(
        padding: const EdgeInsets.only(top: 8),
        child: Row(children: [
          const SizedBox(width: 12, height: 12, child: CircularProgressIndicator(strokeWidth: 1.5)),
          const SizedBox(width: 8),
          Text('Checking this serial number…', style: muted),
        ]),
      );
    }
    final anchorLines = _anchorLines(anchor, muted);
    if (h.isEmpty) {
      return Padding(
        padding: const EdgeInsets.only(top: 8),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('No earlier service record for this serial number.', style: muted), ...anchorLines]),
      );
    }

    final replacement = h.replacement;
    final carry = h.carryOver;
    final shown = h.records.take(5).toList();
    return Container(
      margin: const EdgeInsets.only(top: 10),
      padding: const EdgeInsets.all(13),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.accent700)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            const Icon(PhosphorIconsRegular.clockCounterClockwise, size: 17, color: AppColors.accent),
            const SizedBox(width: 8),
            Expanded(child: Text('Seen before: ${h.records.length} earlier record${h.records.length == 1 ? '' : 's'}', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600))),
          ]),
          ...anchorLines.map((w) => Padding(padding: const EdgeInsets.only(top: 6), child: w)),
          if (replacement != null) ...[
            const SizedBox(height: 8),
            Text(
              'This is a replacement unit issued under ${replacement['reference']} on ${_stamp(replacement['issuedAt'])} in place of ${replacement['replacedSerial']}. ${carry != null ? 'It was issued to this customer, so the warranty counts from the original purchase on ${_purchaseDay(carry['originalPurchaseDate'])}.' : phoneGiven ? 'It was issued to a different customer, so it starts a new warranty here.' : "Enter the customer's phone number to see whether the earlier warranty carries over."}',
              style: TextStyle(fontSize: 12, height: 1.45, color: AppColors.textMuted(0.75)),
            ),
          ],
          if (shown.isNotEmpty) ...[
            const SizedBox(height: 8),
            for (final r in shown)
              Padding(
                padding: const EdgeInsets.only(bottom: 5),
                child: Text.rich(
                  TextSpan(children: [
                    TextSpan(text: '${r['reference']}', style: const TextStyle(fontFamily: 'monospace', color: AppColors.text)),
                    TextSpan(text: ' · ${r['kind'] == 'rma' ? 'RMA' : 'On-site'} · ${_stamp(r['date'])} · ${kSerialRecordStatusLabels['${r['status']}'] ?? labelize('${r['status']}')} · ${r['customerName']}'),
                    if ('${r['summary'] ?? ''}'.isNotEmpty) TextSpan(text: ' — ${r['summary']}', style: TextStyle(color: AppColors.textMuted(0.5))),
                  ]),
                  style: TextStyle(fontSize: 11.5, height: 1.4, color: AppColors.textMuted(0.7)),
                ),
              ),
            if (h.records.length > shown.length) Text('…and ${h.records.length - shown.length} more', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.45))),
          ],
        ],
      ),
    );
  }
}

/// Where the serial's purchase date comes from and the units it is shared with; empty when the anchor is off.
List<Widget> _anchorLines(SerialAnchor? a, TextStyle style) {
  if (a == null || !a.enforced || a.state == 'placeholder' || a.state == 'collision') return const [];
  final root = a.rootSerial.isNotEmpty && a.rootFirstRegisteredOn != null
      ? 'First registered ${_dayFmt.format(a.rootFirstRegisteredOn!)} as ${a.rootSerial}${a.rootFirstJobCode.isEmpty ? '' : ' (${a.rootFirstJobCode})'}.'
      : '';
  return [
    if (a.purchaseDate != null) Text('Purchase date ${_dayFmt.format(a.purchaseDate!)}${a.originCaption.isEmpty ? '' : ' · ${a.originCaption}'}', key: const ValueKey('anchor-origin'), style: style),
    if (a.chainText.isNotEmpty) Text('Units: ${a.chainText}', key: const ValueKey('anchor-chain'), style: style),
    if (root.isNotEmpty) Text(root, style: style),
  ];
}
