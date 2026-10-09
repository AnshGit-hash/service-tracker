import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import '../../models/enums.dart';
import '../../sheets/misc_sheets.dart';
import '../../state/app_state.dart';
import '../../theme/app_theme.dart';
import '../../widgets/common.dart';

class ChallanDetailScreen extends StatefulWidget {
  const ChallanDetailScreen({super.key, required this.challanId});
  final String challanId;
  @override
  State<ChallanDetailScreen> createState() => _ChallanDetailScreenState();
}

class _ChallanDetailScreenState extends State<ChallanDetailScreen> {
  final Set<String> _ticked = {};

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    final c = state.challans.firstWhere((c) => c.id == widget.challanId);
    final units = state.stock.where((u) => c.rmas.contains(u.rma)).toList();
    final receiving = c.dir == ChallanDirection.inward && c.status == ChallanStatus.awaitingReceipt;

    return Scaffold(
      appBar: AppHeader(
        title: c.no,
        subtitle: '${c.centre} · ${c.dir == ChallanDirection.outward ? 'Outward' : 'Inward'}',
        actions: [
          ScIconButton(icon: PhosphorIconsRegular.filePdf, onTap: () => showPdfSheet(context, name: '${c.no} challan', toast: (m) => state.showToast(m))),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
        children: [
          FactCard(rows: [
            FactRow(k: 'Direction', v: c.dir == ChallanDirection.outward ? 'Outward' : 'Inward'),
            FactRow(k: 'Service centre', v: c.centre),
            FactRow(k: 'Created', v: c.created),
            FactRow(k: 'Items', v: '${c.count}'),
            FactRow(k: 'Transport', v: c.transport),
            FactRow(k: 'Linked RMAs', v: c.rmas.join(', ')),
          ]),
          const SizedBox(height: 22),
          const SectionLabel('Units on this challan'),
          if (units.isEmpty)
            Padding(padding: const EdgeInsets.only(top: 4, bottom: 4), child: Text('${c.count} unit(s) — details not tracked individually for this demo record.', style: const TextStyle(fontSize: 12)))
          else
            ...units.map((u) => Padding(
                  padding: const EdgeInsets.only(bottom: 7),
                  child: SelectableUnitRow(
                    sn: u.sn,
                    name: u.name,
                    selected: _ticked.contains(u.sn),
                    onTap: receiving ? () => setState(() => _ticked.contains(u.sn) ? _ticked.remove(u.sn) : _ticked.add(u.sn)) : null,
                  ),
                )),
          const SizedBox(height: 20),
          if (receiving) ...[
            Text('Tick what physically arrived', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.6))),
            const SizedBox(height: 9),
            ScButton(
              label: 'Receive ${_ticked.length} item(s)',
              icon: PhosphorIconsRegular.trayArrowDown,
              expand: true,
              onTap: _ticked.isEmpty ? null : () => state.receiveChallan(c.id),
            ),
          ] else
            ScButton(
              label: 'Regenerate the PDF',
              icon: PhosphorIconsRegular.arrowsClockwise,
              kind: ScButtonKind.secondary,
              expand: true,
              onTap: () => state.showToast('PDF regenerated'),
            ),
          const SizedBox(height: 9),
          ScButton(
            label: 'Share with the centre',
            icon: PhosphorIconsRegular.chatCircleDots,
            kind: ScButtonKind.secondary,
            expand: true,
            onTap: () => showShareSheet(
              context,
              subject: c.no,
              preview: '${c.no} · ${c.count} item(s) to ${c.centre} via ${c.transport}. — SmartCare',
              onSend: (t) => state.showToast('Sent to $t'),
            ),
          ),
        ],
      ),
    );
  }
}
