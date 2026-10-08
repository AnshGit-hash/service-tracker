import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../../data/mock_data.dart';
import '../../models/enums.dart';
import '../../state/app_state.dart';
import '../../widgets/common.dart';

class ChallanNewScreen extends StatefulWidget {
  const ChallanNewScreen({super.key, this.preselectSerial});
  final String? preselectSerial;
  @override
  State<ChallanNewScreen> createState() => _ChallanNewScreenState();
}

class _ChallanNewScreenState extends State<ChallanNewScreen> {
  String? _centre;
  final Set<String> _sel = {};
  final _transporter = TextEditingController();
  final _lr = TextEditingController();

  @override
  void initState() {
    super.initState();
    if (widget.preselectSerial != null) _sel.add(widget.preselectSerial!);
  }

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    final eligible = state.stock.where((u) => u.status == RmaStatus.inForService || u.status == RmaStatus.inHouseRepair).toList();

    return Scaffold(
      appBar: const AppHeader(title: 'New challan', subtitle: 'Outward to a service centre'),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
        children: [
          const SectionLabel('Service centre'),
          ...MockData.serviceCentres.map((c) => Padding(
                padding: const EdgeInsets.only(bottom: 7),
                child: RadioRow(label: c, selected: _centre == c, onTap: () => setState(() => _centre = c)),
              )),
          const SizedBox(height: 18),
          const SectionLabel('Units to send'),
          if (eligible.isEmpty)
            const EmptyState(icon: Icons.inventory_2_outlined, text: 'Nothing eligible to dispatch right now.')
          else
            ...eligible.map((u) => Padding(
                  padding: const EdgeInsets.only(bottom: 7),
                  child: SelectableUnitRow(
                    sn: u.sn,
                    name: u.name,
                    selected: _sel.contains(u.sn),
                    onTap: () => setState(() => _sel.contains(u.sn) ? _sel.remove(u.sn) : _sel.add(u.sn)),
                  ),
                )),
          const SizedBox(height: 18),
          Row(
            children: [
              Expanded(child: ScField(label: 'Transporter', controller: _transporter, hint: 'VRL Logistics')),
              const SizedBox(width: 9),
              Expanded(child: ScField(label: 'LR / docket no', controller: _lr, hint: '88412')),
            ],
          ),
          const SizedBox(height: 20),
          ScButton(
            label: _sel.isEmpty ? 'Tick the units to send' : 'Create challan for ${_sel.length} unit${_sel.length == 1 ? '' : 's'}',
            expand: true,
            onTap: _centre == null || _sel.isEmpty
                ? null
                : () {
                    final rmaCodes = state.rmas.where((r) => r.allUnits.any((u) => _sel.contains(u.sn))).map((r) => r.rma).toSet().toList();
                    state.createChallan(centre: _centre!, serials: _sel.toList(), transporter: _transporter.text.trim(), lr: _lr.text.trim(), rmaCodes: rmaCodes);
                    Navigator.of(context).pop();
                  },
          ),
        ],
      ),
    );
  }
}
