import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import '../../models/enums.dart';
import '../../sheets/info_sheets.dart';
import '../../state/app_state.dart';
import '../../theme/app_theme.dart';
import '../../widgets/common.dart';
import '../challan/challan_detail_screen.dart';
import '../challan/challan_new_screen.dart';
import '../rma/rma_detail_screen.dart';
import 'list_shell.dart';

const _kStockFilters = ['All', 'In-house', 'At centre', 'Ready'];

/// Employee "Stock" tab — every serialized unit currently tracked.
class StockListScreen extends StatefulWidget {
  const StockListScreen({super.key});
  @override
  State<StockListScreen> createState() => _StockListScreenState();
}

class _StockListScreenState extends State<StockListScreen> {
  final _query = TextEditingController();
  String _filter = 'All';

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    var list = state.stock.where((u) {
      return switch (_filter) {
        'In-house' => u.status == RmaStatus.inHouseRepair || u.status == RmaStatus.inForService,
        'At centre' => u.status == RmaStatus.goneForService,
        'Ready' => u.status == RmaStatus.backFromService || u.status == RmaStatus.sameDayReplacement,
        _ => true,
      };
    }).toList();
    final q = _query.text.trim().toLowerCase();
    if (q.isNotEmpty) {
      list = list.where((u) => u.sn.toLowerCase().contains(q) || u.model.toLowerCase().contains(q)).toList();
    }
    return ListShell(
      title: 'Stock',
      subtitle: '${state.stock.length} units tracked',
      search: ScSearchBar(controller: _query, hint: 'Serial or model', onChanged: (_) => setState(() {})),
      filters: FilterChips(options: _kStockFilters, value: _filter, onChanged: (f) => setState(() => _filter = f)),
      rows: list.map((u) => ScListRow(
            title: u.sn,
            sub: '${u.name} · ${u.model}',
            tag: ScTag.rma(u.status),
            icon: PhosphorIconsRegular.mapPin,
            meta: u.where,
            flag: u.rma != '—' ? u.rma : null,
            onTap: () => showUnitInfoSheet(
              context,
              unit: u,
              onOpenRma: u.rma == '—'
                  ? null
                  : () {
                      Navigator.of(context).pop();
                      final match = state.rmas.where((r) => r.rma == u.rma);
                      if (match.isNotEmpty) Navigator.of(context).push(MaterialPageRoute(builder: (_) => RmaDetailScreen(rmaId: match.first.id)));
                    },
              onMoveToChallan: () {
                Navigator.of(context).pop();
                Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChallanNewScreen(preselectSerial: u.sn)));
              },
            ),
          )).toList(),
      emptyLabel: 'No units match this filter.',
      emptyIcon: PhosphorIconsRegular.package,
    );
  }
}

const _kChallanFilters = ['All', 'To receive', 'In transit', 'Closed'];

/// Employee "Challans" tab — outward/inward transport movement.
class ChallansListScreen extends StatefulWidget {
  const ChallansListScreen({super.key});
  @override
  State<ChallansListScreen> createState() => _ChallansListScreenState();
}

class _ChallansListScreenState extends State<ChallansListScreen> {
  final _query = TextEditingController();
  String _filter = 'All';

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    var list = state.challans.where((c) {
      return switch (_filter) {
        'To receive' => c.status == ChallanStatus.awaitingReceipt,
        'In transit' => c.status == ChallanStatus.sent,
        'Closed' => c.status == ChallanStatus.received,
        _ => true,
      };
    }).toList();
    final q = _query.text.trim().toLowerCase();
    if (q.isNotEmpty) {
      list = list.where((c) => c.no.toLowerCase().contains(q) || c.centre.toLowerCase().contains(q)).toList();
    }
    return ListShell(
      title: 'Transport challans',
      subtitle: 'Outward and inward movement',
      search: ScSearchBar(controller: _query, hint: 'Challan no or centre', onChanged: (_) => setState(() {})),
      filters: FilterChips(options: _kChallanFilters, value: _filter, onChanged: (f) => setState(() => _filter = f)),
      rows: list.map((c) => ScListRow(
            title: c.no,
            sub: '${c.centre} · ${c.dir == ChallanDirection.outward ? 'Outward' : 'Inward'}',
            tag: ScTag(
              c.status.label,
              bg: c.status == ChallanStatus.awaitingReceipt ? const Color(0xFF262A60) : AppColors.accent800,
              fg: c.status == ChallanStatus.awaitingReceipt ? const Color(0xFFF5F4FF) : AppColors.accent100,
            ),
            icon: c.dir == ChallanDirection.outward ? PhosphorIconsRegular.arrowUpRight : PhosphorIconsRegular.arrowDownLeft,
            meta: '${c.count} items · ${c.created}',
            onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChallanDetailScreen(challanId: c.id))),
          )).toList(),
      emptyLabel: 'No challans match this filter.',
      emptyIcon: PhosphorIconsRegular.truck,
      fab: ScFab(icon: PhosphorIconsRegular.plus, onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ChallanNewScreen()))),
    );
  }
}

const _kQueueFilters = ['All', 'To accept', 'In repair'];

/// Service-centre "Queue" tab — RMAs routed to this centre.
class QueueListScreen extends StatefulWidget {
  const QueueListScreen({super.key});
  @override
  State<QueueListScreen> createState() => _QueueListScreenState();
}

class _QueueListScreenState extends State<QueueListScreen> {
  String _filter = 'All';

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    var list = state.rmas.where((r) => r.centre == 'HikCare Nagpur').toList();
    list = list.where((r) {
      final s = r.status;
      return switch (_filter) {
        'To accept' => s == RmaStatus.goneForService,
        'In repair' => s == RmaStatus.inHouseRepair,
        _ => true,
      };
    }).toList();
    return ListShell(
      title: 'Incoming queue',
      subtitle: 'HikCare Nagpur · from Zoel India',
      showBack: false,
      filters: FilterChips(options: _kQueueFilters, value: _filter, onChanged: (f) => setState(() => _filter = f)),
      rows: list.map((r) => ScListRow(
            title: r.rma,
            sub: '${r.who} · ${r.allUnits.length} item${r.allUnits.length == 1 ? '' : 's'}',
            tag: ScTag.rma(r.status),
            icon: PhosphorIconsRegular.clock,
            meta: r.created,
            onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => RmaDetailScreen(rmaId: r.id))),
          )).toList(),
      emptyLabel: 'Nothing in the queue right now.',
      emptyIcon: PhosphorIconsRegular.tray,
    );
  }
}
