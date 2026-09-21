import 'package:flutter/material.dart';

import '../../core/challan_view.dart';
import '../../core/helpers.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';

/// Everything a transport challan holds, as the web's "Transport Challan Details" shows it: the summary
/// (who it went to, when, how it was dispatched), whether its PDF is ready, and for every unit what has
/// happened to it since it went out.
class ChallanDetails extends StatelessWidget {
  const ChallanDetails({super.key, required this.challan});
  final Map<String, dynamic> challan;

  @override
  Widget build(BuildContext context) {
    final c = challan;
    final status = '${c['status'] ?? 'open'}';
    final items = (c['items'] as List?) ?? const [];
    final back = receivedCount(items);
    final ordered = itemsReceivedFirst(items);
    final sent = dispatchSummary(c);
    final createdBy = '${c['createdByName'] ?? ''}'.trim();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        // What matters first: where the challan stands, then (below) every unit on it.
        FactCard(rows: [
          FactRow(k: 'Status', v: labelize(status)),
          FactRow(k: 'Units', v: '${items.length} total · $back received back'),
          FactRow(k: 'Created', v: '${formatDateTime(c['createdAt'])}${createdBy.isEmpty ? '' : ' · $createdBy'}'),
          if (sent != null) FactRow(k: 'Sent', v: sent),
        ]),
        const SizedBox(height: 22),
        const SectionLabel('Units on this challan'),
        if (ordered.isEmpty)
          Padding(padding: const EdgeInsets.only(top: 4), child: Text('No units were added to this challan.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.5))))
        else
          for (final item in ordered) Padding(padding: const EdgeInsets.only(bottom: 10), child: ChallanUnitCard(item: item, challanStatus: status)),
        const SizedBox(height: 12),
        const SectionLabel('Challan details'),
        FactCard(rows: [
          FactRow(k: 'Service centre', v: orDash(c['serviceCenterName'])),
          FactRow(k: 'Last updated', v: formatDateTime(c['updatedAt'])),
          FactRow(k: 'Weight', v: orDash(c['weight'], 'Not added')),
          for (final r in dispatchExtraRows(c)) FactRow(k: r.k, v: r.v),
          FactRow(k: 'Notes', v: orDash(c['notes'], 'No notes added.')),
          FactRow(k: 'Challan PDF', v: '${c['pdfUrl'] ?? ''}'.isEmpty ? 'Not generated yet' : 'Ready'),
        ]),
      ],
    );
  }
}

/// One unit on a challan: what it is, where it stands now, and (once back) what the service centre did.
class ChallanUnitCard extends StatelessWidget {
  const ChallanUnitCard({super.key, required this.item, required this.challanStatus});
  final Map item;
  final String challanStatus;

  @override
  Widget build(BuildContext context) {
    final phase = challanItemPhase(challanStatus, item);
    final receive = item['receiveDetails'] is Map ? item['receiveDetails'] as Map : null;
    final reversals = (item['receiveReversalHistory'] as List?) ?? const [];
    final logistics = receive == null ? null : returnLogistics(receive);
    final model = '${item['modelNo'] ?? ''}'.trim();

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(color: AppColors.bg, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(child: Text(orDash(item['productName'], 'Product'), style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500, height: 1.3))),
              const SizedBox(width: 8),
              _phaseTag(phase),
            ],
          ),
          if (model.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 2), child: Text(model, style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.6)))),
          const SizedBox(height: 10),
          _line('Serial', orDash(item['serialNumber']), mono: true),
          _line('Customer', orDash(item['customerName'], 'N/A')),
          _line('RMA', orDash(item['rmaCode'], 'N/A'), mono: true),
          _line('Problem', orDash(item['problemDescription'], 'N/A')),
          _line('Started as', labelize('${item['startingStatus'] ?? 'in_for_service'}')),
          const SizedBox(height: 8),
          const FadeRule(),
          const SizedBox(height: 10),
          if (receive != null) ...[
            Row(
              children: [
                _actionTag('${receive['action'] ?? ''}'),
                const SizedBox(width: 10),
                Expanded(child: Text(formatDateTime(receive['receivedAt']), style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.55)))),
              ],
            ),
            const SizedBox(height: 8),
            _line('Repair cost', rupees(receive['repairCost'])),
            _line('Returned serial', orDash(receive['newSerialNumber'], orDash(item['serialNumber'])), mono: true),
            if (logistics != null) ...[
              _line('Return trip', logistics),
              _line('Courier share', rupees(receive['inboundCourierCharge'])),
            ],
            _line('Remarks', orDash(receive['remarks'], 'No remarks')),
          ] else
            _waiting(phase),
          if (reversals.isNotEmpty) ...[
            const SizedBox(height: 6),
            Text(
              receive == null
                  ? 'Last receive was reversed on ${formatDateTime((reversals.last is Map ? reversals.last['reversedAt'] : null))}.'
                  : '${reversals.length} reversal${reversals.length == 1 ? '' : 's'} recorded.',
              style: const TextStyle(fontSize: 11.5, color: AppColors.warning),
            ),
          ],
        ],
      ),
    );
  }

  Widget _waiting(ChallanItemPhase phase) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(phase == ChallanItemPhase.notSent ? PhosphorIconsRegular.hourglass : PhosphorIconsRegular.truck, size: 16, color: AppColors.textMuted(0.5)),
        const SizedBox(width: 9),
        Expanded(
          child: Text(
            phase == ChallanItemPhase.notSent ? 'This unit has not left yet: the challan is still open.' : 'This unit has not been received back from the service centre yet.',
            style: TextStyle(fontSize: 12, height: 1.45, color: AppColors.textMuted(0.6)),
          ),
        ),
      ],
    );
  }

  static Widget _phaseTag(ChallanItemPhase p) => switch (p) {
        ChallanItemPhase.received => ScTag(phaseLabel(p), bg: AppColors.neutral800, fg: AppColors.neutral100, small: true),
        ChallanItemPhase.awaiting => ScTag(phaseLabel(p), bg: AppColors.accent800, fg: AppColors.accent100, small: true),
        ChallanItemPhase.notSent => ScTag(phaseLabel(p), bg: AppColors.neutral900, fg: AppColors.neutral400, small: true),
      };

  static Widget _actionTag(String action) => action == 'returned_unrepaired'
      ? ScTag(receiveActionLabel(action), bg: AppColors.dangerGround, fg: AppColors.dangerText, small: true)
      : ScTag(receiveActionLabel(action), bg: AppColors.accent900, fg: AppColors.accent200, small: true);

  static Widget _line(String k, String v, {bool mono = false}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(width: 104, child: Text(k, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.45)))),
          Expanded(child: Text(v, style: TextStyle(fontSize: 12.5, fontFamily: mono ? 'Menlo' : null, fontFamilyFallback: mono ? const ['monospace'] : null))),
        ],
      ),
    );
  }
}
