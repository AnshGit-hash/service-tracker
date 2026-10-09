import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import '../../models/enums.dart';
import '../../models/models.dart';
import '../../sheets/misc_sheets.dart';
import '../../state/app_state.dart';
import '../../widgets/common.dart';
import '../rma/rma_detail_screen.dart';
import '../scanner/scanner_overlay.dart';
import '../wizard/new_rma_wizard.dart';
import 'list_shell.dart';

const _kRequestFilters = ['All', 'Open', 'Under repair', 'Ready', 'Delivered'];

Widget rmaRow(BuildContext context, Rma r, {bool showFlag = true}) {
  final status = r.status;
  return ScListRow(
    title: r.rma,
    sub: '${r.who} · ${r.allUnits.length} item${r.allUnits.length == 1 ? '' : 's'}',
    tag: ScTag.rma(status),
    icon: PhosphorIconsRegular.clock,
    meta: r.created,
    flag: showFlag && r.centre != '—' ? r.centre : null,
    onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => RmaDetailScreen(rmaId: r.id))),
  );
}

bool _matchesFilter(Rma r, String filter) {
  final s = r.status;
  return switch (filter) {
    'Open' => s == RmaStatus.inForService || s == RmaStatus.goneForService,
    'Under repair' => s == RmaStatus.inHouseRepair,
    'Ready' => s == RmaStatus.backFromService,
    'Delivered' => s == RmaStatus.closed,
    _ => true,
  };
}

/// Employee / firmAdmin "RMAs" tab — all service requests for the firm.
class RequestsListScreen extends StatefulWidget {
  const RequestsListScreen({super.key, this.showBack = false});
  final bool showBack;
  @override
  State<RequestsListScreen> createState() => _RequestsListScreenState();
}

class _RequestsListScreenState extends State<RequestsListScreen> {
  final _query = TextEditingController();
  String _filter = 'All';

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    final isEmployee = state.role == AppRole.employee;
    var list = state.rmas.where((r) => _matchesFilter(r, _filter)).toList();
    final q = _query.text.trim().toLowerCase();
    if (q.isNotEmpty) {
      list = list.where((r) => r.rma.toLowerCase().contains(q) || r.who.toLowerCase().contains(q) || r.allUnits.any((u) => u.sn.toLowerCase().contains(q))).toList();
    }
    return ListShell(
      title: 'Service requests',
      subtitle: '${state.rmas.length} RMAs · 168 of 200 this month',
      showBack: widget.showBack,
      headerActions: [
        ScIconButton(icon: PhosphorIconsRegular.filePdf, onTap: () => showPdfSheet(context, name: 'Service register · Sep 2026', toast: (m) => state.showToast(m))),
      ],
      search: ScSearchBar(controller: _query, hint: 'RMA code, customer, serial', onScan: () async {
        final r = await openScanner(context);
        if (r != null) setState(() => _query.text = r);
      }, onChanged: (_) => setState(() {})),
      filters: FilterChips(options: _kRequestFilters, value: _filter, onChanged: (f) => setState(() => _filter = f)),
      rows: list.map((r) => rmaRow(context, r)).toList(),
      emptyLabel: 'No requests match this filter.',
      emptyIcon: PhosphorIconsRegular.tray,
      fab: isEmployee
          ? ScFab(icon: PhosphorIconsRegular.plus, onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const NewRmaWizard())))
          : null,
    );
  }
}

/// Customer "My repairs" tab.
class MyRepairsListScreen extends StatelessWidget {
  const MyRepairsListScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    final list = state.rmas.where((r) => r.mine).toList();
    return ListShell(
      title: 'My repairs',
      subtitle: '${state.me.name} · ${kPhone(state)}',
      showBack: false,
      rows: list.map((r) => rmaRow(context, r, showFlag: true)).toList(),
      emptyLabel: 'No repairs yet.',
      emptyIcon: PhosphorIconsRegular.tray,
      fab: ScFab(
        icon: PhosphorIconsRegular.scan,
        onTap: () async {
          final r = await openScanner(context);
          if (r != null) state.showToast('Serial $r matched RMA 2026-ZOL4471');
        },
      ),
    );
  }
}

String kPhone(AppState state) => state.rmas.firstWhere((r) => r.mine, orElse: () => state.rmas.first).phone;
