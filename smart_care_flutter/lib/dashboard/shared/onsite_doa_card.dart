import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../../core/helpers.dart';
import '../../core/onsite_branch.dart';
import '../../core/onsite_doa.dart';
import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/dynamic_form_sheet.dart';
import '../../widgets/photo_strip.dart';
import '../../widgets/sheet_scaffold.dart';

final _dateFmt = DateFormat('d MMM yyyy');

String _date(dynamic v) {
  final d = DateTime.tryParse('${v ?? ''}');
  return d == null ? '—' : _dateFmt.format(d.toLocal());
}

/// Every DOA request on the job, newest first, with the actions each side can take:
/// the engineer can withdraw a request the office hasn't approved; the office
/// approves (and picks the replacement unit), rejects, or calls off an approved one.
class OnsiteDoaCard extends StatelessWidget {
  const OnsiteDoaCard({super.key, required this.job, required this.isEngineer, required this.onChanged});
  final Map<String, dynamic> job;
  final bool isEngineer;

  /// Called after a change went through, so the caller can refresh.
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) {
    final doas = doaRequestsOf(job).reversed.toList();
    if (doas.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SizedBox(height: 24),
        const SectionLabel('DOA requests'),
        for (final d in doas) ...[_DoaCard(job: job, doa: d, isEngineer: isEngineer, onChanged: onChanged), const SizedBox(height: 10)],
      ],
    );
  }
}

class _DoaCard extends StatelessWidget {
  const _DoaCard({required this.job, required this.doa, required this.isEngineer, required this.onChanged});
  final Map<String, dynamic> job;
  final Map<String, dynamic> doa;
  final bool isEngineer;
  final VoidCallback onChanged;

  String get _status => '${doa['status']}';
  Map<String, dynamic>? get _replacement => doa['replacement'] is Map ? Map<String, dynamic>.from(doa['replacement'] as Map) : null;

  @override
  Widget build(BuildContext context) {
    final labels = isEngineer ? kDoaStatusLabels : kDoaStatusLabelsOffice;
    final active = _status == 'requested' || _status == 'approved';
    final photos = [for (final u in (doa['photos'] as List? ?? const [])) (url: '$u', label: 'Fault')];
    final faulty = [
      '${doa['faultySerialNumber'] ?? ''}',
      '${doa['productName'] ?? ''}',
    ].where((s) => s.trim().isNotEmpty).join(' · ');
    final replacement = _replacement;
    final replacementNotes = '${replacement?['notes'] ?? ''}';
    return Container(
      padding: const EdgeInsets.all(13),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: active ? AppColors.accent700 : AppColors.neutral800)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(child: Text(_date(doa['requestedAt']), style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5)))),
              ScTag(labels[_status] ?? _status, bg: active ? AppColors.accent800 : AppColors.neutral900, fg: active ? AppColors.accent100 : AppColors.neutral300, small: true),
            ],
          ),
          const SizedBox(height: 10),
          FactCard(rows: [
            FactRow(k: 'Faulty unit', v: faulty.isEmpty ? '—' : faulty, width: 110),
            FactRow(k: 'Reason', v: '${doa['reason'] ?? '—'}', width: 110),
            if ('${doa['notes'] ?? ''}'.isNotEmpty) FactRow(k: 'Notes', v: '${doa['notes']}', width: 110),
            if (replacement != null) FactRow(k: 'New unit', v: doaReplacementLine(replacement), width: 110),
            if (doaStockSourceLine(replacement, centerName: '${job['branchName'] ?? ''}') case final source?) FactRow(k: 'Taken from', v: source, width: 110),
            if (replacementNotes.isNotEmpty) FactRow(k: 'Office note', v: replacementNotes, width: 110),
            if (_status == 'rejected') FactRow(k: 'Rejected', v: '${doa['rejectReason'] ?? ''}'.isEmpty ? _date(doa['rejectedAt']) : '${doa['rejectReason']}', width: 110),
            if (_status == 'cancelled') FactRow(k: 'Cancelled', v: '${doa['cancelReason'] ?? ''}'.isEmpty ? _date(doa['cancelledAt']) : '${doa['cancelReason']}', width: 110),
            if (_status == 'delivered') FactRow(k: 'Handed over', v: _date(doa['deliveredAt']), width: 110),
          ]),
          if (_status == 'delivered')
            if (doaFaultyAtCenterLine(doa, centerName: '${job['branchName'] ?? ''}') case final note?) Padding(padding: const EdgeInsets.only(top: 8), child: Text(note, style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.55)))),
          if (photos.isNotEmpty) ...[const SizedBox(height: 10), PhotoStrip(photos: photos)],
          ..._actions(context),
        ],
      ),
    );
  }

  List<Widget> _actions(BuildContext context) {
    final id = recordId(job);
    final did = recordId(doa);
    Future<void> run(Future<bool> Function() action) async {
      if (await action() && context.mounted) onChanged();
    }

    final out = <Widget>[];
    Widget gap() => const SizedBox(height: 9);
    if (isEngineer) {
      if (_status == 'requested') {
        out
          ..add(const SizedBox(height: 12))
          ..add(ScButton(
            label: 'Withdraw request',
            icon: PhosphorIconsRegular.x,
            kind: ScButtonKind.secondary,
            expand: true,
            onTap: () => run(() => context.read<AppSession>().send('POST', '/api/on-site/requests/$id/doa/$did/cancel', body: {'reason': 'Withdrawn by the engineer.'}, success: 'DOA request withdrawn.')),
          ));
      }
      return out;
    }

    // The office.
    if (_status == 'requested') {
      out
        ..add(const SizedBox(height: 12))
        ..add(ScButton(label: 'Approve and choose the new unit', icon: PhosphorIconsRegular.checkCircle, expand: true, onTap: () => run(() => _approve(context))))
        ..add(gap())
        ..add(ScButton(label: 'Reject', icon: PhosphorIconsRegular.x, kind: ScButtonKind.danger, expand: true, onTap: () => run(() => _reject(context))));
    } else if (_status == 'approved') {
      out
        ..add(const SizedBox(height: 12))
        ..add(ScButton(label: 'Call off this DOA', icon: PhosphorIconsRegular.x, kind: ScButtonKind.danger, expand: true, onTap: () => run(() => _callOff(context))));
    }
    return out;
  }

  Future<bool> _approve(BuildContext context) async {
    final session = context.read<AppSession>();
    final id = recordId(job);
    List<Map<String, dynamic>> options = const [];
    String? centerName;
    // Stock options come from firm stock (Stock) or a center's shelf (Branches); with neither on the unit is typed in by hand.
    if (session.moduleOn('stock') || session.moduleOn('branches')) {
      try {
        final res = await session.api.request('GET', '/api/on-site/requests/$id/doa/stock-options');
        final data = res.data is Map ? res.data as Map : const {};
        final raw = data['options'];
        options = raw is List ? [for (final o in raw.whereType<Map>()) Map<String, dynamic>.from(o)] : const [];
        if ('${data['source']}' == 'branch') centerName = '${data['branchName'] ?? ''}'.isEmpty ? 'This service center' : '${data['branchName']}';
      } catch (e) {
        session.showToast(friendlyError(e), error: true);
        return false;
      }
    }
    if (!context.mounted) return false;
    final body = await _showApproveSheet(context, options: options, productName: '${(job['productDetails'] as Map?)?['name'] ?? ''}', centerName: centerName);
    if (body == null) return false;
    return session.send('POST', '/api/on-site/requests/$id/doa/${recordId(doa)}/approve', body: body, success: 'DOA approved. The engineer has been told.');
  }

  Future<bool> _reject(BuildContext context) async {
    final session = context.read<AppSession>();
    final body = await showDynamicFormSheet(context, title: 'Reject DOA', subtitle: 'The engineer goes back to work on the job.', submitLabel: 'Reject', fields: const [FieldSpec('reason', 'Reason (the engineer will see this)', required: true, multiline: true)]);
    if (body == null) return false;
    return session.send('POST', '/api/on-site/requests/${recordId(job)}/doa/${recordId(doa)}/reject', body: {'reason': body['reason']}, success: 'DOA rejected.');
  }

  Future<bool> _callOff(BuildContext context) async {
    final session = context.read<AppSession>();
    final body = await showDynamicFormSheet(context, title: 'Call off this DOA', subtitle: 'The new unit goes back to stock and the engineer goes back to work on the job.', submitLabel: 'Call off', fields: const [FieldSpec('reason', 'Reason (the engineer will see this)', required: true, multiline: true)]);
    if (body == null) return false;
    return session.send('POST', '/api/on-site/requests/${recordId(job)}/doa/${recordId(doa)}/cancel', body: {'reason': body['reason']}, success: 'DOA called off.');
  }
}

/// The office picks the unit the engineer hands over: one from replacement stock
/// (matching products first), or one that isn't in stock, typed in by hand.
/// Resolves to the request body for the approve route.
Future<Map<String, dynamic>?> _showApproveSheet(BuildContext context, {required List<Map<String, dynamic>> options, required String productName, String? centerName}) {
  final query = TextEditingController();
  final serial = TextEditingController();
  final product = TextEditingController(text: productName);
  final model = TextEditingController();
  final notes = TextEditingController();
  var manual = options.isEmpty;
  String? chosen;

  return showScSheet<Map<String, dynamic>>(
    context,
    title: 'Approve the DOA',
    subtitle: centerName == null ? 'Choose the new unit the engineer will hand over.' : 'Choose the new unit from $centerName\'s stock.',
    child: StatefulBuilder(builder: (context, setState) {
      final q = query.text.trim().toLowerCase();
      final shown = (q.isEmpty ? options : options.where((o) => '${o['serialNumber']} ${o['productName']} ${o['modelNo']}'.toLowerCase().contains(q))).take(40).toList();
      final ready = manual ? serial.text.trim().isNotEmpty && product.text.trim().length >= 2 : chosen != null;
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (!manual) ...[
            ScSearchBar(controller: query, hint: 'Search stock by serial, product or model', onChanged: (_) => setState(() {})),
            const SizedBox(height: 10),
            if (shown.isEmpty) Padding(padding: const EdgeInsets.symmetric(vertical: 12), child: Text('No unit in stock matches.', style: TextStyle(fontSize: 13, color: AppColors.textMuted(0.6)))),
            for (final o in shown)
              Material(
                type: MaterialType.transparency,
                child: ListTile(
                  contentPadding: EdgeInsets.zero,
                  dense: true,
                  selected: chosen == '${o['id']}',
                  selectedColor: AppColors.accent,
                  title: Text('${o['serialNumber']}', style: const TextStyle(fontSize: 14, fontFamily: 'monospace')),
                  subtitle: Text([
                    '${o['productName'] ?? ''}',
                    if ('${o['modelNo'] ?? ''}'.isNotEmpty) '${o['modelNo']}',
                    if (o['suggested'] == true) 'matches this job',
                  ].join(' · '), style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.55))),
                  trailing: chosen == '${o['id']}' ? const Icon(PhosphorIconsFill.checkCircle, size: 20, color: AppColors.accent) : null,
                  onTap: () => setState(() => chosen = '${o['id']}'),
                ),
              ),
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton(
                onPressed: () => setState(() => manual = true),
                style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap),
                child: const Text('The unit isn\'t in stock: enter it by hand', style: TextStyle(fontSize: 12.5, color: AppColors.accent)),
              ),
            ),
          ] else ...[
            if (options.isEmpty && centerName != null) ...[
              InfoBanner(icon: PhosphorIconsRegular.package, text: '$centerName has no unit in its stock. Ask the firm to send one over, or enter the serial of a unit that is coming from elsewhere.'),
              const SizedBox(height: 12),
            ],
            ScField(label: 'Serial number of the new unit *', controller: serial, monospace: true, scan: true, onChanged: (_) => setState(() {})),
            const SizedBox(height: 12),
            ScField(label: 'Product *', controller: product, onChanged: (_) => setState(() {})),
            const SizedBox(height: 12),
            ScField(label: 'Model', controller: model),
            if (options.isNotEmpty)
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton(
                  onPressed: () => setState(() => manual = false),
                  style: TextButton.styleFrom(padding: const EdgeInsets.only(top: 8), minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap),
                  child: const Text('Pick from stock instead', style: TextStyle(fontSize: 12.5, color: AppColors.accent)),
                ),
              ),
          ],
          const SizedBox(height: 12),
          ScField(label: 'Note for the engineer (optional)', controller: notes, maxLines: 2),
          const SizedBox(height: 18),
          ScButton(
            label: 'Approve and tell the engineer',
            expand: true,
            onTap: ready
                ? () => Navigator.of(context).pop(<String, dynamic>{
                      if (manual) ...{'serialNumber': serial.text.trim(), 'productName': product.text.trim(), 'modelNo': model.text.trim()} else 'stockItemId': chosen,
                      'notes': notes.text.trim(),
                    })
                : null,
          ),
        ],
      );
    }),
  );
}
