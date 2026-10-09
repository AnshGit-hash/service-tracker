import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import '../../models/enums.dart';
import '../../models/models.dart';
import '../../sheets/info_sheets.dart';
import '../../state/app_state.dart';
import '../../widgets/common.dart';
import '../rma/rma_detail_screen.dart';
import '../scanner/scanner_overlay.dart';

class SerialSearchScreen extends StatefulWidget {
  const SerialSearchScreen({super.key});
  @override
  State<SerialSearchScreen> createState() => _SerialSearchScreenState();
}

class _SerialSearchScreenState extends State<SerialSearchScreen> {
  final _query = TextEditingController();

  Future<void> _scan() async {
    final r = await openScanner(context);
    if (r != null) setState(() => _query.text = r);
  }

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    final isSc = state.role == AppRole.serviceCenter;
    final q = _query.text.trim().toLowerCase();
    final results = q.isEmpty ? <StockUnit>[] : state.stock.where((u) => u.sn.toLowerCase().contains(q)).toList();

    return Scaffold(
      appBar: AppHeader(title: 'Find by serial', subtitle: isSc ? 'HikCare Nagpur queue' : 'Zoel India stock'),
      body: Padding(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 18),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ScSearchBar(controller: _query, hint: 'C1148829371', onScan: _scan, onChanged: (_) => setState(() {})),
            const SizedBox(height: 12),
            Expanded(
              child: q.isEmpty
                  ? const EmptyState(icon: PhosphorIconsRegular.magnifyingGlass, text: 'Type or scan a serial number to search.')
                  : results.isEmpty
                      ? const EmptyState(icon: PhosphorIconsRegular.magnifyingGlass, text: 'No unit with that serial in the queue')
                      : ListView.separated(
                          itemCount: results.length,
                          separatorBuilder: (_, _) => const SizedBox(height: 9),
                          itemBuilder: (context, i) {
                            final u = results[i];
                            return ScListRow(
                              title: u.sn,
                              sub: '${u.name} · ${u.model}',
                              tag: ScTag.rma(u.status),
                              icon: PhosphorIconsRegular.mapPin,
                              meta: u.where,
                              flag: u.rma != '—' ? u.rma : null,
                              onTap: () {
                                final match = state.rmas.where((r) => r.rma == u.rma);
                                if (match.isNotEmpty) {
                                  Navigator.of(context).push(MaterialPageRoute(builder: (_) => RmaDetailScreen(rmaId: match.first.id)));
                                } else {
                                  showUnitInfoSheet(context, unit: u, onOpenRma: null, onMoveToChallan: () => Navigator.of(context).pop());
                                }
                              },
                            );
                          },
                        ),
            ),
          ],
        ),
      ),
    );
  }
}
