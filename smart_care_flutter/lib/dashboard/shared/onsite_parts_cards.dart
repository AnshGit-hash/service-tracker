import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../../core/helpers.dart';
import '../../core/onsite_branch.dart';
import '../../core/onsite_parts.dart';
import '../../core/onsite_warranty.dart';
import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/dynamic_form_sheet.dart';
import '../../widgets/photo_strip.dart';
import '../../widgets/sheet_scaffold.dart';
import '../../widgets/pdf_viewer_screen.dart';
import 'issue_from_stock_sheet.dart';

final _dateFmt = DateFormat('d MMM yyyy');

String _date(dynamic v) {
  final d = DateTime.tryParse('${v ?? ''}');
  return d == null ? '—' : _dateFmt.format(d.toLocal());
}

/// The warranty decision for the office and the engineer: what was checked, the
/// photos, and the office's override if there is one. The office can change it.
class OnsiteWarrantyCard extends StatelessWidget {
  const OnsiteWarrantyCard({super.key, required this.job, required this.canOverride, required this.onChanged});
  final Map<String, dynamic> job;
  final bool canOverride;

  /// Called after the office changes the decision, so the caller can refresh.
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) {
    final w = job['warranty'];
    if (w is! Map) return const SizedBox.shrink();
    final effective = effectiveWarrantyOf(job) == 'in_warranty';
    final override = w['override'] is Map ? w['override'] as Map : null;
    final reasons = ((w['reasons'] as List?) ?? const []).map((r) => kWarrantyReasonLabels['$r'] ?? '$r').toList();
    final photos = <({String url, String label})>[
      if ('${w['invoiceUrl'] ?? ''}'.isNotEmpty) (url: '${w['invoiceUrl']}', label: 'Invoice'),
      for (final u in (w['evidencePhotos'] as List? ?? const [])) (url: '$u', label: 'Damage'),
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SizedBox(height: 24),
        const SectionLabel('Warranty'),
        FactCard(rows: [
          FactRow(k: 'Decision', v: effective ? 'In warranty' : 'Out of warranty', width: 110),
          if (override != null) FactRow(k: 'Checked by engineer', v: '${w['decision']}' == 'in_warranty' ? 'In warranty' : 'Out of warranty', width: 110),
          if (reasons.isNotEmpty) FactRow(k: 'Because', v: reasons.join(', '), width: 110),
          FactRow(k: 'Sale date', v: w['saleDate'] == null ? '—' : _date(w['saleDate']), width: 110),
          FactRow(k: 'Warranty', v: w['warrantyMonths'] == null ? '—' : '${w['warrantyMonths']} months', width: 110),
          FactRow(k: 'Expires', v: w['expiresOn'] == null ? '—' : _date(w['expiresOn']), width: 110),
          if ('${w['notes'] ?? ''}'.isNotEmpty) FactRow(k: 'Notes', v: '${w['notes']}', width: 110),
        ]),
        if (override != null) ...[
          const SizedBox(height: 10),
          InfoBanner(icon: PhosphorIconsRegular.shieldCheck, text: 'The office ${'${override['decision']}' == 'in_warranty' ? 'approved' : 'declined'} the warranty: ${override['reason'] ?? ''}'),
        ],
        if (photos.isNotEmpty) ...[
          const SizedBox(height: 12),
          PhotoStrip(photos: photos),
        ],
        if (canOverride) ...[
          const SizedBox(height: 12),
          ScButton(label: 'Change warranty decision', icon: PhosphorIconsRegular.shieldCheck, kind: ScButtonKind.secondary, expand: true, onTap: () => _override(context, effective)),
        ],
      ],
    );
  }

  Future<void> _override(BuildContext context, bool currentlyIn) async {
    final session = context.read<AppSession>();
    final body = await showDynamicFormSheet(
      context,
      title: 'Change warranty decision',
      subtitle: 'Currently ${currentlyIn ? 'in warranty' : 'out of warranty'}. Any priced part is recalculated.',
      submitLabel: 'Change',
      initial: {'decision': currentlyIn ? 'out_of_warranty' : 'in_warranty'},
      fields: const [
        FieldSpec('decision', 'New decision', options: ['in_warranty', 'out_of_warranty']),
        FieldSpec('reason', 'Reason (the engineer will see this)', required: true, multiline: true),
      ],
    );
    if (body == null) return;
    final ok = await session.send('POST', '/api/on-site/requests/${recordId(job)}/warranty/override', body: {'decision': body['decision'], 'reason': body['reason']}, success: 'Warranty decision changed.');
    if (ok && context.mounted) onChanged();
  }
}

/// Every part request on the job, newest first, with the actions each side can take.
class OnsitePartsCard extends StatelessWidget {
  const OnsitePartsCard({super.key, required this.job, required this.isEngineer, required this.onChanged});
  final Map<String, dynamic> job;
  final bool isEngineer;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) {
    final parts = partRequestsOf(job).reversed.toList();
    if (parts.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SizedBox(height: 24),
        const SectionLabel('Part requests'),
        for (final p in parts) ...[_PartCard(job: job, part: p, isEngineer: isEngineer, onChanged: onChanged), const SizedBox(height: 10)],
      ],
    );
  }
}

class _PartCard extends StatelessWidget {
  const _PartCard({required this.job, required this.part, required this.isEngineer, required this.onChanged});
  final Map<String, dynamic> job;
  final Map<String, dynamic> part;
  final bool isEngineer;
  final VoidCallback onChanged;

  String get _status => '${part['status']}';
  Map? get _quote => part['quote'] is Map ? part['quote'] as Map : null;

  @override
  Widget build(BuildContext context) {
    final labels = isEngineer ? kPartStatusLabels : kPartStatusLabelsOffice;
    final items = (part['items'] as List? ?? const []).whereType<Map>();
    final photos = [for (final u in (part['photos'] as List? ?? const [])) (url: '$u', label: 'Part')];
    final quote = _quote;
    final active = ['requested', 'quoted', 'sent'].contains(_status);
    return Container(
      padding: const EdgeInsets.all(13),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: active ? AppColors.accent700 : AppColors.neutral800)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(child: Text(_date(part['requestedAt']), style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5)))),
              ScTag(labels[_status] ?? _status, bg: active ? AppColors.accent800 : AppColors.neutral900, fg: active ? AppColors.accent100 : AppColors.neutral300, small: true),
            ],
          ),
          const SizedBox(height: 10),
          for (final i in items) Padding(padding: const EdgeInsets.only(bottom: 4), child: Text('${i['name']}${(int.tryParse('${i['quantity']}') ?? 1) > 1 ? '  ×${i['quantity']}' : ''}', style: const TextStyle(fontSize: 14))),
          if ('${part['notes'] ?? ''}'.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 4), child: Text('${part['notes']}', style: TextStyle(fontSize: 12.5, height: 1.4, color: AppColors.textMuted(0.6)))),
          if (photos.isNotEmpty) ...[const SizedBox(height: 10), PhotoStrip(photos: photos)],
          if (issuedFromStockLine(part, centerName: '${job['branchName'] ?? ''}') case final issued?) ...[
            const SizedBox(height: 10),
            InfoBanner(icon: PhosphorIconsRegular.package, text: issued),
          ],
          if (faultyCollectedLine(part) case final collected?) Padding(padding: const EdgeInsets.only(top: 8), child: Text(collected, style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.55)))),
          if (quote != null && _status != 'cancelled') ...[
            const SizedBox(height: 12),
            FactCard(rows: [
              FactRow(k: 'Part cost', v: formatRupees(quote['partsCost'] ?? 0), width: 110),
              FactRow(k: 'Service charge', v: formatRupees(quote['serviceCharge'] ?? 0), width: 110),
              FactRow(k: 'Collect from customer', v: formatRupees(quote['collectFromCustomer'] ?? 0), width: 110),
              if ('${quote['notes'] ?? ''}'.isNotEmpty) FactRow(k: 'Note', v: '${quote['notes']}', width: 110),
            ]),
            if (isEngineer && active) ...[
              const SizedBox(height: 10),
              InfoBanner(
                icon: PhosphorIconsRegular.currencyInr,
                text: ((quote['collectFromCustomer'] as num?) ?? 0) > 0 ? 'Collect ${formatRupees(quote['collectFromCustomer'])} from the customer.' : 'Nothing to collect from the customer (warranty).',
              ),
            ],
          ],
          if (_status == 'sent' && part['expectedAt'] != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text('Expected ${_date(part['expectedAt'])}', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.55)))),
          if (_status == 'cancelled' && '${part['cancelReason'] ?? ''}'.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 8), child: Text('Cancelled: ${part['cancelReason']}', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.55)))),
          ..._actions(context),
        ],
      ),
    );
  }

  List<Widget> _actions(BuildContext context) {
    final session = context.read<AppSession>();
    final id = recordId(job);
    final pid = recordId(part);
    Widget gap() => const SizedBox(height: 9);
    Future<void> run(Future<bool> Function() action) async {
      if (await action() && context.mounted) onChanged();
    }

    final out = <Widget>[];
    if (isEngineer) {
      if (_status == 'quoted' || _status == 'sent') {
        out
          ..add(const SizedBox(height: 12))
          ..add(ScButton(label: 'Part received: resume work', icon: PhosphorIconsRegular.package, expand: true, onTap: () => run(() => session.send('POST', '/api/on-site/requests/$id/part-requests/$pid/received', body: {}, success: 'Work resumed.'))));
      } else if (_status == 'requested') {
        out
          ..add(const SizedBox(height: 12))
          ..add(ScButton(label: 'Withdraw request', icon: PhosphorIconsRegular.x, kind: ScButtonKind.secondary, expand: true, onTap: () => run(() => session.send('POST', '/api/on-site/requests/$id/part-requests/$pid/cancel', body: {'reason': 'Withdrawn by the engineer.'}, success: 'Request withdrawn.'))));
      }
      return out;
    }

    // The office.
    if (_status == 'requested' || _status == 'quoted') {
      out
        ..add(const SizedBox(height: 12))
        ..add(ScButton(label: _status == 'requested' ? 'Price the part' : 'Change the price', icon: PhosphorIconsRegular.currencyInr, kind: _status == 'requested' ? ScButtonKind.primary : ScButtonKind.secondary, expand: true, onTap: () => run(() => _price(context))));
    }
    if (_status == 'quoted') {
      out
        ..add(gap())
        ..add(ScButton(label: 'Mark as sent to the engineer', icon: PhosphorIconsRegular.truck, expand: true, onTap: () => run(() => _dispatch(context))));
    }
    if (active(_status)) {
      out
        ..add(gap())
        ..add(ScButton(label: 'Cancel request', icon: PhosphorIconsRegular.x, kind: ScButtonKind.danger, expand: true, onTap: () => run(() => _cancel(context))));
    }
    return out;
  }

  static bool active(String s) => s == 'requested' || s == 'quoted' || s == 'sent';

  Future<bool> _price(BuildContext context) async {
    final session = context.read<AppSession>();
    final inWarranty = effectiveWarrantyOf(job) == 'in_warranty';
    final result = await _showQuoteSheet(context, inWarranty: inWarranty, existing: _quote);
    if (result == null) return false;
    return session.send('POST', '/api/on-site/requests/${recordId(job)}/part-requests/${recordId(part)}/quote', body: result, success: 'Part priced. The engineer has been told.');
  }

  Future<bool> _dispatch(BuildContext context) async {
    final session = context.read<AppSession>();
    final path = '/api/on-site/requests/${recordId(job)}/part-requests/${recordId(part)}';
    // A ticket that belongs to a service center can hand the part over from that center's shelf.
    var options = StockIssueOptions();
    if (job['branchId'] != null && session.moduleOn('branches')) {
      try {
        options = StockIssueOptions.fromJson((await session.api.request('GET', '$path/stock-options')).data);
      } catch (e) {
        session.showToast(friendlyError(e), error: true);
        return false;
      }
    }
    if (!context.mounted) return false;
    final body = options.usable
        ? await showIssueFromStockSheet(context, options: options)
        : await showDynamicFormSheet(context, title: 'Mark as sent', submitLabel: 'Mark sent', fields: const [
            FieldSpec('expectedAt', 'Expected on (optional)', hint: 'YYYY-MM-DD'),
            FieldSpec('notes', 'Courier / notes (optional)', multiline: true),
          ]);
    if (body == null) return false;
    return session.send('POST', '$path/dispatch', body: {'expectedAt': body['expectedAt'], 'notes': body['notes'], if (body['issueFromStock'] != null) 'issueFromStock': body['issueFromStock']}, success: body['issueFromStock'] != null ? 'Marked as sent and taken off the center\'s stock. The engineer has been told.' : 'Marked as sent. The engineer has been told.');
  }

  Future<bool> _cancel(BuildContext context) async {
    final session = context.read<AppSession>();
    final body = await showDynamicFormSheet(context, title: 'Cancel part request', subtitle: 'The engineer goes back to work on the job.', submitLabel: 'Cancel request', fields: const [FieldSpec('reason', 'Reason (the engineer will see this)', required: true, multiline: true)]);
    if (body == null) return false;
    return session.send('POST', '/api/on-site/requests/${recordId(job)}/part-requests/${recordId(part)}/cancel', body: {'reason': body['reason']}, success: 'Part request cancelled.');
  }
}

/// The office prices a part: what it costs, the service charge, and what the
/// engineer should collect. The amount to collect follows the warranty (nothing
/// when in warranty) until the office types a different one.
Future<Map<String, dynamic>?> _showQuoteSheet(BuildContext context, {required bool inWarranty, Map? existing}) {
  final parts = TextEditingController(text: existing == null ? '' : '${existing['partsCost']}');
  final service = TextEditingController(text: existing == null ? '0' : '${existing['serviceCharge']}');
  final collect = TextEditingController();
  final notes = TextEditingController(text: existing == null ? '' : '${existing['notes'] ?? ''}');
  var touched = existing != null && existing['manualAmount'] == true;
  if (touched) collect.text = '${existing['collectFromCustomer']}';

  double num0(TextEditingController c) => double.tryParse(c.text.trim()) ?? 0;
  double auto() => amountToCollect(inWarranty: inWarranty, partsCost: num0(parts), serviceCharge: num0(service));

  return showScSheet<Map<String, dynamic>>(
    context,
    title: 'Price the part',
    subtitle: inWarranty ? 'In warranty: the customer pays nothing unless you set an amount.' : 'Out of warranty: the customer pays parts + service.',
    child: StatefulBuilder(builder: (context, setState) {
      if (!touched) collect.text = auto() == auto().roundToDouble() ? '${auto().toInt()}' : auto().toStringAsFixed(2);
      final valid = parts.text.trim().isNotEmpty && double.tryParse(parts.text.trim()) != null && (double.tryParse(service.text.trim()) ?? -1) >= 0 && (double.tryParse(collect.text.trim()) ?? -1) >= 0;
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ScField(label: 'Part cost (₹)', controller: parts, keyboardType: const TextInputType.numberWithOptions(decimal: true), onChanged: (_) => setState(() {})),
          const SizedBox(height: 12),
          ScField(label: 'Service charge (₹)', controller: service, keyboardType: const TextInputType.numberWithOptions(decimal: true), onChanged: (_) => setState(() {})),
          const SizedBox(height: 12),
          ScField(
            label: 'Collect from the customer (₹)',
            controller: collect,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            onChanged: (_) => setState(() => touched = true),
          ),
          if (touched) ...[
            const SizedBox(height: 6),
            GestureDetector(onTap: () => setState(() => touched = false), child: const Text('Use the warranty rule again', style: TextStyle(fontSize: 12, color: AppColors.accent))),
          ],
          const SizedBox(height: 12),
          ScField(label: 'Note for the engineer (optional)', controller: notes, maxLines: 2),
          const SizedBox(height: 18),
          ScButton(
            label: 'Approve and tell the engineer',
            expand: true,
            onTap: valid
                ? () => Navigator.of(context).pop(<String, dynamic>{
                      'partsCost': parts.text.trim(),
                      'serviceCharge': service.text.trim().isEmpty ? '0' : service.text.trim(),
                      if (touched) 'collectFromCustomer': collect.text.trim(),
                      'notes': notes.text.trim(),
                    })
                : null,
          ),
        ],
      );
    }),
  );
}

/// What the visit cost and how it was paid, plus what was damaged and the
/// customer's report. Shown once the job is closed (for every role).
class OnsiteBillingCard extends StatelessWidget {
  const OnsiteBillingCard({super.key, required this.job});
  final Map<String, dynamic> job;

  @override
  Widget build(BuildContext context) {
    final billing = job['billing'] is Map ? job['billing'] as Map : null;
    final payment = job['payment'] is Map ? job['payment'] as Map : null;
    final closure = job['closureDetails'] is Map ? job['closureDetails'] as Map : const {};
    final damaged = (closure['damagedItems'] as List? ?? const []).whereType<Map>().toList();
    final fsr = '${job['fsrUrl'] ?? ''}';
    if (billing == null && payment == null && damaged.isEmpty && fsr.isEmpty) return const SizedBox.shrink();

    final due = ((billing?['amountDue'] ?? payment?['amountDue'] ?? 0) as num).toDouble();
    final collected = ((payment?['amountCollected'] ?? 0) as num).toDouble();
    final balance = payment != null ? ((payment['balance'] ?? 0) as num).toDouble() : due;
    final screenshot = '${payment?['screenshotUrl'] ?? ''}';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SizedBox(height: 24),
        const SectionLabel('Payment'),
        FactCard(rows: [
          FactRow(k: 'Amount due', v: formatRupees(due), width: 120),
          if (((billing?['partsCost'] ?? 0) as num) > 0) FactRow(k: 'Part cost', v: formatRupees(billing!['partsCost']), width: 120),
          if (((billing?['serviceCharge'] ?? 0) as num) > 0) FactRow(k: 'Service charge', v: formatRupees(billing!['serviceCharge']), width: 120),
          if (payment != null) ...[
            FactRow(k: 'Collected', v: formatRupees(collected), width: 120),
            FactRow(k: 'Paid by', v: '${payment['mode']}' == 'online' ? 'Online' : 'Cash', width: 120),
            if ('${payment['reference'] ?? ''}'.isNotEmpty) FactRow(k: 'Reference', v: '${payment['reference']}', width: 120),
            if ('${payment['notes'] ?? ''}'.isNotEmpty) FactRow(k: 'Note', v: '${payment['notes']}', width: 120),
          ],
          if (balance > 0) FactRow(k: 'Still to pay', v: formatRupees(balance), width: 120),
        ]),
        if (due > 0 && payment == null) Padding(padding: const EdgeInsets.only(top: 8), child: Text('No payment was recorded for this job.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.55)))),
        if (screenshot.isNotEmpty) ...[const SizedBox(height: 12), PhotoStrip(photos: [(url: screenshot, label: 'Payment')])],
        if (damaged.isNotEmpty) ...[
          const SizedBox(height: 24),
          const SectionLabel('Damaged items'),
          for (final d in damaged) Padding(padding: const EdgeInsets.only(bottom: 4), child: Text('${d['name']}${'${d['note'] ?? ''}'.isEmpty ? '' : ' · ${d['note']}'}', style: const TextStyle(fontSize: 13.5))),
        ],
        if (fsr.isNotEmpty) ...[
          const SizedBox(height: 16),
          ScButton(label: 'View service report', icon: PhosphorIconsRegular.filePdf, kind: ScButtonKind.secondary, expand: true, onTap: () => openDocument(context, fsr, title: 'Service report')),
        ],
      ],
    );
  }
}
