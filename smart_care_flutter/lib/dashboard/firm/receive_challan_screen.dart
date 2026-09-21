import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/challan_logistics.dart';
import '../../core/challan_view.dart';
import '../../core/helpers.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/scan_screen.dart';
import 'firm_data.dart';
import 'logistics_panel.dart';

/// Receiving units back from the service centre: search by challan number, serial number, product or
/// customer instead of scrolling every pending unit, tick what has come back, say what was done to each.
/// What is ticked stays ticked (and keeps what was typed for it) while the search changes.
///
/// Pops with `true` once the units have been received.
class ReceiveChallanScreen extends StatefulWidget {
  const ReceiveChallanScreen({super.key, required this.challans, this.initialQuery = '', this.scan = _scanSerial});

  /// The firm's transport challans, as the challans list loaded them.
  final List<Map<String, dynamic>> challans;

  /// A search to start with, e.g. a challan number.
  final String initialQuery;

  /// How a serial number is scanned. A test swaps this, as there is no camera there.
  final Future<String?> Function(BuildContext context) scan;

  static Future<String?> _scanSerial(BuildContext context) => scanCode(context, title: 'Scan a serial number');

  @override
  State<ReceiveChallanScreen> createState() => _ReceiveChallanScreenState();
}

/// What is being entered for one unit that is coming back.
class _Entry {
  String action = 'repaired';
  final cost = TextEditingController();
  final newSerial = TextEditingController();
  final remarks = TextEditingController();
  void dispose() {
    cost.dispose();
    newSerial.dispose();
    remarks.dispose();
  }
}

class _ReceiveChallanScreenState extends State<ReceiveChallanScreen> {
  late final List<Map<String, dynamic>> _units = receivableUnits(widget.challans);
  late final _query = TextEditingController(text: widget.initialQuery);
  final _selected = <String>{};
  final _entries = <String, _Entry>{};
  final _logistics = LogisticsController();
  bool _sending = false;

  _Entry _entry(String key) => _entries.putIfAbsent(key, _Entry.new);

  @override
  void dispose() {
    _query.dispose();
    _logistics.dispose();
    for (final e in _entries.values) {
      e.dispose();
    }
    super.dispose();
  }

  List<Map<String, dynamic>> get _shown => _units.where((u) => unitMatchesSearch(u, _query.text)).toList();

  Map<String, dynamic>? _unitFor(String key) => _units.where((u) => receivableKey(u) == key).firstOrNull;

  void _toggle(Map<String, dynamic> unit) => setState(() {
        final key = receivableKey(unit);
        if (!_selected.remove(key)) _selected.add(key);
      });

  void _toggleShown() => setState(() {
        final keys = _shown.map(receivableKey).toList();
        if (keys.every(_selected.contains)) {
          _selected.removeAll(keys);
        } else {
          _selected.addAll(keys);
        }
      });

  Future<void> _scan() async {
    final value = (await widget.scan(context))?.trim();
    if (value == null || value.isEmpty || !mounted) return;
    setState(() => _query.text = value);
    // Scanning a serial number is a deliberate act: if it names exactly one unit, that unit is ticked.
    final found = _shown;
    if (found.length == 1) {
      setState(() => _selected.add(receivableKey(found.first)));
      context.read<FirmData>().session.showToast('Ticked ${found.first['serialNumber']}.');
    }
  }

  Future<void> _receive() async {
    final d = context.read<FirmData>();
    final chosen = [for (final key in _selected) if (_unitFor(key) != null) _unitFor(key)!];
    // Check every ticked unit, including any the search is hiding; show the one that needs attention.
    for (final unit in chosen) {
      final e = _entry(receivableKey(unit));
      String? problem;
      if (e.action == 'replaced' && e.newSerial.text.trim().isEmpty) {
        problem = 'Enter the new serial number for ${unit['serialNumber']} (replaced).';
      } else if (e.cost.text.trim().isNotEmpty && (num.tryParse(e.cost.text.trim()) ?? -1) < 0) {
        problem = 'Enter a valid repair cost for ${unit['serialNumber']}.';
      }
      if (problem != null) {
        if (!unitMatchesSearch(unit, _query.text)) setState(() => _query.clear());
        d.session.showToast(problem, error: true);
        return;
      }
    }
    final trip = _logistics.read();
    final tripError = logisticsError(trip, hand: handCarryNeedsName(forReturn: true));
    if (tripError != null) {
      d.session.showToast(tripError, error: true);
      return;
    }
    final logistics = logisticsBody(trip);
    setState(() => _sending = true);
    final ok = await d.send(
      'POST',
      '/api/firm-admin/transport-challans/receive',
      body: {
        'items': [
          for (final unit in chosen)
            () {
              final e = _entry(receivableKey(unit));
              return {
                'originChallanId': unit['originChallanId'],
                'serialNumber': unit['serialNumber'],
                'action': e.action,
                'repairCost': num.tryParse(e.cost.text.trim()) ?? 0,
                'newSerialNumber': e.newSerial.text.trim(),
                'remarks': e.remarks.text.trim(),
              };
            }(),
        ],
        'logistics': ?logistics,
      },
      success: 'Items received.',
    );
    if (!mounted) return;
    if (ok) {
      Navigator.of(context).pop(true);
    } else {
      setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final shown = _shown;
    final query = _query.text.trim();
    final allShownTicked = shown.isNotEmpty && shown.every((u) => _selected.contains(receivableKey(u)));
    final hiddenTicked = _selected.where((k) => !shown.any((u) => receivableKey(u) == k)).length;

    return Scaffold(
      appBar: AppHeader(title: 'Receive items', subtitle: '${_units.length} unit${_units.length == 1 ? '' : 's'} awaiting return'),
      body: ListView(
        keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 32),
        children: [
          ScSearchBar(controller: _query, hint: 'Challan no. or serial number', onScan: _scan, onChanged: (_) => setState(() {})),
          const SizedBox(height: 10),
          if (_selected.isNotEmpty) ...[
            _selectedBar(hiddenTicked),
            const SizedBox(height: 10),
          ],
          Row(
            children: [
              Expanded(child: Text(shown.isEmpty ? '' : (query.isEmpty ? '${shown.length} pending' : '${shown.length} match${shown.length == 1 ? '' : 'es'}'), style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5)))),
              if (shown.length > 1) TextButton(onPressed: _toggleShown, child: Text(allShownTicked ? 'Untick shown' : 'Tick all shown')),
            ],
          ),
          if (shown.isEmpty)
            EmptyState(
              icon: PhosphorIconsRegular.trayArrowDown,
              text: _units.isEmpty ? 'Nothing is waiting to be received.' : 'No pending unit matches "$query".',
              padding: const EdgeInsets.symmetric(vertical: 34),
            )
          else
            ..._rows(shown),
          const SizedBox(height: 18),
          LogisticsPanel(controller: _logistics, units: _selected.length, forReturn: true),
          const SizedBox(height: 18),
          ScButton(
            label: _sending ? 'Receiving…' : (_selected.isEmpty ? 'Tick the units that came back' : 'Receive ${_selected.length} unit${_selected.length == 1 ? '' : 's'}'),
            icon: PhosphorIconsRegular.trayArrowDown,
            expand: true,
            onTap: _selected.isEmpty || _sending ? null : _receive,
          ),
        ],
      ),
    );
  }

  /// The units, with a small heading each time the challan changes.
  List<Widget> _rows(List<Map<String, dynamic>> shown) {
    final out = <Widget>[];
    Object? lastChallan;
    for (final unit in shown) {
      if (unit['originChallanId'] != lastChallan) {
        lastChallan = unit['originChallanId'];
        out.add(Padding(
          padding: const EdgeInsets.only(top: 8, bottom: 6),
          child: Text('${unit['challanNumber'] ?? ''}  ·  ${unit['serviceCenterName'] ?? ''}', style: TextStyle(fontSize: 11, letterSpacing: 0.3, color: AppColors.textMuted(0.5))),
        ));
      }
      out.add(_unitBlock(unit));
    }
    return out;
  }

  Widget _unitBlock(Map<String, dynamic> unit) {
    final key = receivableKey(unit);
    final ticked = _selected.contains(key);
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SelectableUnitRow(
            sn: '${unit['serialNumber']}',
            name: ['${unit['productName'] ?? ''}', '${unit['customerName'] ?? ''}', '${unit['rmaCode'] ?? ''}'].where((s) => s.trim().isNotEmpty).join(' · '),
            selected: ticked,
            onTap: () => _toggle(unit),
          ),
          if (ticked) _entryForm(key),
        ],
      ),
    );
  }

  /// What was done to a unit that came back.
  Widget _entryForm(String key) {
    final e = _entry(key);
    return Padding(
      padding: const EdgeInsets.fromLTRB(4, 10, 4, 4),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final a in const ['repaired', 'replaced', 'returned_unrepaired'])
              Material(
                color: Colors.transparent,
                child: InkWell(
                  onTap: () => setState(() => e.action = a),
                  borderRadius: BorderRadius.circular(20),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
                    decoration: BoxDecoration(border: Border.all(color: e.action == a ? AppColors.accent : AppColors.divider), borderRadius: BorderRadius.circular(20)),
                    child: Text(labelize(a), style: TextStyle(fontSize: 11, color: e.action == a ? AppColors.accent : AppColors.text)),
                  ),
                ),
              ),
          ]),
          const SizedBox(height: 10),
          ScField(label: 'Repair cost (₹)', controller: e.cost, hint: '0', keyboardType: const TextInputType.numberWithOptions(decimal: true)),
          if (e.action == 'replaced') ...[
            const SizedBox(height: 10),
            ScField(label: 'New serial number', controller: e.newSerial, monospace: true, scan: true),
          ],
          const SizedBox(height: 10),
          ScField(label: 'Remarks (optional)', controller: e.remarks),
        ],
      ),
    );
  }

  /// What is ticked, wherever the search has moved on to.
  Widget _selectedBar(int hidden) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(12, 8, 8, 8),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
      child: Row(
        children: [
          Expanded(
            child: Text(
              hidden > 0 ? '${_selected.length} ticked ($hidden hidden by the search)' : '${_selected.length} ticked',
              style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w500),
            ),
          ),
          TextButton(
            onPressed: () => setState(_selected.clear),
            style: TextButton.styleFrom(minimumSize: Size.zero, padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2), tapTargetSize: MaterialTapTargetSize.shrinkWrap),
            child: const Text('Clear'),
          ),
        ],
      ),
    );
  }
}
