import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/contact_text.dart';
import '../../core/helpers.dart';
import '../../core/onsite_ticket.dart' show localPhoneDigits;
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/scan_screen.dart';
import '../shared/error_retry.dart';
import 'firm_data.dart';

/// New transport challan, the way the website does it: pick the service centre by searching (or add a new
/// one right there when nobody matches), then find the units to send by serial number or RMA code instead
/// of scrolling through the whole stock. What is ticked stays ticked while the search changes.
///
/// Pops with `true` once the challan has been created.
class CreateChallanScreen extends StatefulWidget {
  const CreateChallanScreen({super.key, this.scan = _scanSerial, this.searchDelay = const Duration(milliseconds: 350)});

  /// How a serial number is scanned. A test swaps this, as there is no camera there.
  final Future<String?> Function(BuildContext context) scan;

  /// How long typing must pause before the stock is searched.
  final Duration searchDelay;

  static Future<String?> _scanSerial(BuildContext context) => scanCode(context, title: 'Scan a serial number');

  @override
  State<CreateChallanScreen> createState() => _CreateChallanScreenState();
}

class _CreateChallanScreenState extends State<CreateChallanScreen> {
  /// How many units show before the user searches; the rest are one tap away.
  static const _preview = 6;

  /// The most that one search shows at a time.
  static const _cap = 50;

  // ---- service centre
  List<Map<String, dynamic>> _centres = [];
  bool _centresLoading = true;
  String? _centresError;
  Map<String, dynamic>? _centre;
  final _centreQuery = TextEditingController();
  bool _addingNew = false;
  final _newName = TextEditingController();
  final _newPhone = TextEditingController();
  final _newAddress = TextEditingController();
  bool _newTouched = false;
  bool _centreSaving = false;

  // ---- units
  final _unitQuery = TextEditingController();
  Timer? _debounce;
  int _seq = 0;
  bool _searching = true;
  String? _searchError;
  List<Map<String, dynamic>> _results = [];
  int? _stockTotal;
  bool _showAll = false;

  /// Every unit seen in any search, by key, so a ticked unit is still known after the search moves on.
  final _seen = <String, Map<String, dynamic>>{};
  final _selected = <String>{};

  final _notes = TextEditingController();
  bool _creating = false;

  String _key(Map item) => item['source'] == 'replacement_stock' ? 'stock-${item['replacementStockId']}' : '${item['serviceRequestId']}-${item['serialNumber']}';

  @override
  void initState() {
    super.initState();
    _loadCentres();
    _search();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    for (final c in [_centreQuery, _newName, _newPhone, _newAddress, _unitQuery, _notes]) {
      c.dispose();
    }
    super.dispose();
  }

  FirmData get _d => context.read<FirmData>();

  // ------------------------------------------------------------------ service centre

  Future<void> _loadCentres() async {
    setState(() {
      _centresLoading = true;
      _centresError = null;
    });
    try {
      final res = await _d.session.api.request('GET', '/api/firm-admin/service-contacts');
      if (!mounted) return;
      setState(() {
        _centres = normalizeItems(res.data);
        _centresLoading = false;
      });
    } catch (e) {
      if (mounted) {
        setState(() {
          _centresError = friendlyError(e);
          _centresLoading = false;
        });
      }
    }
  }

  void _chooseCentre(Map<String, dynamic> centre) {
    _centre = centre;
    _centreQuery.clear();
    _addingNew = false;
    _newName.clear();
    _newPhone.clear();
    _newAddress.clear();
    _newTouched = false;
  }

  /// A new centre is typed as one line, name and number together: the form follows it until edited by hand.
  void _followTyped() {
    if (_newTouched) return;
    final read = newContactFromText(_centreQuery.text);
    _newName.text = read.name;
    _newPhone.text = read.phone;
  }

  Future<void> _saveCentre() async {
    final name = _newName.text.trim();
    final phone = _newPhone.text.trim();
    final d = _d;
    if (name.isEmpty) return d.session.showToast('Enter the service centre\'s name.', error: true);
    if (localPhoneDigits(phone).length < 6) return d.session.showToast('Enter the service centre\'s phone number.', error: true);
    // The same number is the same place: use the one already saved rather than adding it twice.
    final digits = localPhoneDigits(phone);
    final existing = _centres.where((c) => localPhoneDigits('${c['phone'] ?? ''}') == digits).firstOrNull;
    if (existing != null) {
      d.session.showToast('That number is already saved as ${existing['name']}. Selected.');
      return setState(() => _chooseCentre(existing));
    }
    setState(() => _centreSaving = true);
    try {
      final res = await d.session.api.request('POST', '/api/firm-admin/service-contacts', body: {'name': name, 'phone': phone, 'address': _newAddress.text.trim(), 'email': ''});
      final created = Map<String, dynamic>.from(res.data as Map);
      d.session.showToast('Service centre saved.');
      if (mounted) {
        setState(() {
          _centres = [..._centres, created]..sort((a, b) => '${a['name']}'.toLowerCase().compareTo('${b['name']}'.toLowerCase()));
          _chooseCentre(created);
        });
      }
    } catch (e) {
      d.session.showToast(friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _centreSaving = false);
    }
  }

  // ------------------------------------------------------------------ units

  /// Looks the stock up after typing pauses; an answer to an older search is ignored.
  void _searchSoon() {
    _debounce?.cancel();
    _debounce = Timer(widget.searchDelay, _search);
  }

  /// Looks the stock up for what is in the search box right now.
  Future<void> _search() async {
    _debounce?.cancel();
    final query = _unitQuery.text.trim();
    final seq = ++_seq;
    setState(() {
      _searching = true;
      _searchError = null;
      if (query.isEmpty) _showAll = false;
    });
    try {
      final res = await _d.session.api.request('GET', '/api/firm-admin/transport-challans/stock${query.isEmpty ? '' : '?search=${Uri.encodeQueryComponent(query)}'}');
      if (!mounted || seq != _seq) return;
      final found = normalizeItems(res.data);
      setState(() {
        _results = found;
        if (query.isEmpty) _stockTotal = found.length;
        for (final item in found) {
          _seen[_key(item)] = item;
        }
        _searching = false;
      });
    } catch (e) {
      if (mounted && seq == _seq) {
        setState(() {
          _searchError = friendlyError(e);
          _searching = false;
        });
      }
    }
  }

  Future<void> _scan() async {
    final value = (await widget.scan(context))?.trim();
    if (value == null || value.isEmpty || !mounted) return;
    _unitQuery.text = value;
    await _search();
    // Scanning a serial number is a deliberate act: if it names exactly one unit, that unit is added.
    if (!mounted || _unitQuery.text.trim() != value || _results.length != 1) return;
    final only = _results.first;
    setState(() => _selected.add(_key(only)));
    _d.session.showToast('Added ${only['serialNumber']}.');
  }

  List<Map<String, dynamic>> get _shown {
    final searching = _unitQuery.text.trim().isNotEmpty;
    if (searching) return _results.take(_cap).toList();
    return _showAll ? _results : _results.take(_preview).toList();
  }

  void _toggle(Map<String, dynamic> item) => setState(() {
        final key = _key(item);
        if (!_selected.remove(key)) _selected.add(key);
      });

  void _toggleShown() => setState(() {
        final keys = _shown.map(_key).toList();
        if (keys.every(_selected.contains)) {
          _selected.removeAll(keys);
        } else {
          _selected.addAll(keys);
        }
      });

  // ------------------------------------------------------------------ create

  bool get _ready => _centre != null && _selected.isNotEmpty && !_creating;

  Future<void> _create() async {
    final centre = _centre;
    if (centre == null || _selected.isEmpty) return;
    final items = [for (final key in _selected) if (_seen[key] != null) _seen[key]!];
    setState(() => _creating = true);
    final ok = await _d.send(
      'POST',
      '/api/firm-admin/transport-challans',
      body: {
        'serviceCenterId': recordId(centre),
        'serviceCenterName': centre['name'],
        'notes': _notes.text.trim(),
        'items': [
          for (final item in items)
            if (item['source'] == 'replacement_stock')
              {
                'replacementStockId': item['replacementStockId'],
                'serialNumber': item['serialNumber'],
                'productName': item['productName'],
                'modelNo': item['modelNo'],
                'problemDescription': item['problemDescription'],
              }
            else
              {
                'serviceRequestId': item['serviceRequestId'],
                'rmaCode': item['rmaCode'],
                'customerName': item['customerName'],
                'serialNumber': item['serialNumber'],
                'productName': item['productName'],
                'modelNo': item['modelNo'],
                'problemDescription': item['problemDescription'],
                'status': item['status'],
              },
        ],
      },
      success: 'Transport challan created.',
    );
    if (!mounted) return;
    if (ok) {
      Navigator.of(context).pop(true);
    } else {
      setState(() => _creating = false);
    }
  }

  // ------------------------------------------------------------------ build

  @override
  Widget build(BuildContext context) {
    final label = _centre == null
        ? 'Choose a service centre'
        : _selected.isEmpty
            ? 'Add the units to send'
            : 'Create challan for ${_selected.length} unit${_selected.length == 1 ? '' : 's'}';
    return Scaffold(
      appBar: const AppHeader(title: 'New transport challan'),
      body: ListView(
        keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 32),
        children: [
          const SectionLabel('Service centre'),
          _centreSection(),
          const SizedBox(height: 26),
          const SectionLabel('Units to send'),
          _unitsSection(),
          const SizedBox(height: 22),
          ScField(label: 'Notes (optional)', controller: _notes, maxLines: 2),
          const SizedBox(height: 18),
          ScButton(label: _creating ? 'Creating…' : label, icon: PhosphorIconsRegular.truck, expand: true, onTap: _ready ? _create : null),
        ],
      ),
    );
  }

  // ---- service centre section

  Widget _centreSection() {
    final centre = _centre;
    if (centre != null) {
      final detail = ['${centre['phone'] ?? ''}', '${centre['address'] ?? ''}'].where((s) => s.trim().isNotEmpty).join(' · ');
      return Container(
        padding: const EdgeInsets.fromLTRB(14, 12, 8, 12),
        decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.accent)),
        child: Row(
          children: [
            const Icon(PhosphorIconsRegular.buildings, size: 20, color: AppColors.accent),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('${centre['name'] ?? ''}', style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w500)),
                  if (detail.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 2), child: Text(detail, maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.55)))),
                ],
              ),
            ),
            TextButton(onPressed: () => setState(() => _centre = null), child: const Text('Change')),
          ],
        ),
      );
    }

    if (_centresLoading) return const Padding(padding: EdgeInsets.symmetric(vertical: 18), child: Center(child: CircularProgressIndicator()));
    if (_centresError != null && _centres.isEmpty) return ErrorRetry(message: _centresError!, onRetry: _loadCentres);

    final query = _centreQuery.text.trim();
    final matches = query.isEmpty ? _centres.take(3).toList() : _centres.where((c) => contactMatches(c, query)).take(20).toList();
    final exact = _centres.any((c) => '${c['name']}'.trim().toLowerCase() == query.toLowerCase());
    final showForm = query.isNotEmpty && (matches.isEmpty || _addingNew);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ScSearchBar(
          controller: _centreQuery,
          hint: 'Search or type a new service centre',
          onChanged: (_) => setState(() {
            _followTyped();
            if (_centreQuery.text.trim().isEmpty) _addingNew = false;
          }),
        ),
        const SizedBox(height: 8),
        if (!showForm) ...[
          for (final c in matches) Padding(padding: const EdgeInsets.only(bottom: 6), child: _centreRow(c)),
          if (query.isEmpty && _centres.length > matches.length)
            Padding(padding: const EdgeInsets.only(top: 2), child: Text('${_centres.length} service centres: type to search.', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.45)))),
          if (query.isEmpty && _centres.isEmpty) Text('No service centres yet: type a name and number to add one.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.5))),
          if (query.isNotEmpty && !exact)
            TextButton.icon(
              onPressed: () => setState(() {
                _addingNew = true;
                _newTouched = false;
                _followTyped();
              }),
              icon: const Icon(PhosphorIconsRegular.plus, size: 16),
              label: Text('Add "$query" as a new service centre'),
            ),
        ] else
          _newCentreForm(matches.isEmpty),
      ],
    );
  }

  /// One centre in the list: a single compact row, so the units below stay in view.
  Widget _centreRow(Map<String, dynamic> c) {
    final sub = ['${c['phone'] ?? ''}', '${c['address'] ?? ''}'].where((s) => s.trim().isNotEmpty).join(' · ');
    return Material(
      color: AppColors.surface,
      borderRadius: BorderRadius.circular(AppRadius.md),
      child: InkWell(
        onTap: () => setState(() => _chooseCentre(c)),
        borderRadius: BorderRadius.circular(AppRadius.md),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: BoxDecoration(borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
          child: Row(
            children: [
              Icon(PhosphorIconsRegular.buildings, size: 18, color: AppColors.textMuted(0.5)),
              const SizedBox(width: 11),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('${c['name'] ?? ''}', maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w500)),
                    if (sub.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 1), child: Text(sub, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.5)))),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _newCentreForm(bool nobodyMatched) {
    void touched(String _) => _newTouched = true;
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            const Icon(PhosphorIconsRegular.buildings, size: 18, color: AppColors.accent),
            const SizedBox(width: 9),
            Expanded(child: Text(nobodyMatched ? 'No matching service centre: add a new one' : 'Add a new service centre', style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w500))),
          ]),
          const SizedBox(height: 12),
          ScField(label: 'Name *', controller: _newName, onChanged: touched),
          const SizedBox(height: 10),
          ScField(label: 'Phone *', controller: _newPhone, keyboardType: TextInputType.phone, onChanged: touched),
          const SizedBox(height: 10),
          ScField(label: 'Address', controller: _newAddress, maxLines: 2, onChanged: touched),
          const SizedBox(height: 14),
          ScButton(label: _centreSaving ? 'Saving…' : 'Save service centre', icon: PhosphorIconsRegular.check, expand: true, onTap: _centreSaving ? null : _saveCentre),
        ],
      ),
    );
  }

  // ---- units section

  Widget _unitsSection() {
    final query = _unitQuery.text.trim();
    final shown = _shown;
    final allShownTicked = shown.isNotEmpty && shown.every((i) => _selected.contains(_key(i)));
    final hidden = query.isEmpty ? _results.length - shown.length : (_results.length > _cap ? _results.length - _cap : 0);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (_selected.isNotEmpty) ...[
          _selectedChips(),
          const SizedBox(height: 12),
        ],
        ScSearchBar(
          controller: _unitQuery,
          hint: 'Serial number or RMA code',
          onScan: _scan,
          onChanged: (_) {
            setState(() => _searching = true);
            _searchSoon();
          },
        ),
        const SizedBox(height: 10),
        if (_searchError != null && _results.isEmpty)
          ErrorRetry(message: _searchError!, onRetry: _search)
        else if (_searching && _results.isEmpty)
          const Padding(padding: EdgeInsets.symmetric(vertical: 18), child: Center(child: CircularProgressIndicator()))
        else ...[
          Row(
            children: [
              Expanded(
                child: Text(
                  _searching
                      ? 'Searching…'
                      : query.isEmpty
                          ? (_results.isEmpty ? '' : '${_results.length} unit${_results.length == 1 ? '' : 's'} in service stock')
                          : (_results.isEmpty ? '' : '${_results.length} match${_results.length == 1 ? '' : 'es'}'),
                  style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5)),
                ),
              ),
              if (shown.length > 1) TextButton(onPressed: _toggleShown, child: Text(allShownTicked ? 'Untick shown' : 'Tick all shown')),
            ],
          ),
          if (shown.isEmpty && !_searching)
            EmptyState(
              icon: PhosphorIconsRegular.package,
              text: query.isEmpty ? 'Nothing eligible to dispatch right now.' : 'No unit matches "$query".',
              padding: const EdgeInsets.symmetric(vertical: 30),
            )
          else
            for (final item in shown)
              Padding(
                padding: const EdgeInsets.only(bottom: 7),
                child: SelectableUnitRow(
                  sn: '${item['serialNumber']}',
                  name: _unitLine(item),
                  selected: _selected.contains(_key(item)),
                  onTap: () => _toggle(item),
                ),
              ),
          if (hidden > 0)
            query.isEmpty
                ? TextButton(onPressed: () => setState(() => _showAll = true), child: Text('Show all ${_results.length} units'))
                : Padding(padding: const EdgeInsets.only(top: 2), child: Text('Showing the first $_cap: type more to narrow it down.', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.45)))),
          if (query.isEmpty && _stockTotal != null && _stockTotal! > _preview && !_showAll)
            Padding(padding: const EdgeInsets.only(top: 2), child: Text('Search by serial number or RMA code to find a unit quickly.', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.45)))),
        ],
      ],
    );
  }

  String _unitLine(Map item) {
    if (item['source'] == 'replacement_stock') {
      final parts = [
        '${item['productName'] ?? ''}',
        item['status'] == 'unrepaired' ? 'Replacement stock · unrepaired' : 'Replacement stock',
      ];
      return parts.where((p) => p.trim().isNotEmpty).join(' · ');
    }
    final parts = [
      '${item['productName'] ?? ''}',
      '${item['customerName'] ?? ''}',
      '${item['rmaCode'] ?? ''}',
      if ('${item['customerNewSerial'] ?? ''}'.isNotEmpty) 'customer\'s new unit ${item['customerNewSerial']}',
    ];
    return parts.where((p) => p.trim().isNotEmpty).join(' · ');
  }

  /// What is ticked, wherever the search has moved on to: each can be taken off with its x.
  Widget _selectedChips() {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Expanded(child: Text('${_selected.length} selected', style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w500))),
            TextButton(
              onPressed: () => setState(_selected.clear),
              style: TextButton.styleFrom(minimumSize: Size.zero, padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2), tapTargetSize: MaterialTapTargetSize.shrinkWrap),
              child: const Text('Clear'),
            ),
          ]),
          const SizedBox(height: 6),
          Wrap(
            spacing: 7,
            runSpacing: 4,
            children: [
              for (final key in _selected)
                InputChip(
                  key: ValueKey('chip-$key'),
                  label: Text('${_seen[key]?['serialNumber'] ?? key}', style: const TextStyle(fontSize: 11.5, fontFamily: 'Menlo', fontFamilyFallback: ['monospace'])),
                  onDeleted: () => setState(() => _selected.remove(key)),
                  visualDensity: VisualDensity.compact,
                ),
            ],
          ),
        ],
      ),
    );
  }
}
