import 'dart:async';

import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../../core/contact_text.dart';
import '../../core/helpers.dart';
import '../../core/onsite_branch.dart';
import '../../core/onsite_ticket.dart';
import '../../core/serial_anchor.dart';
import '../../core/serial_history.dart';
import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/sheet_scaffold.dart';
import 'photo_field.dart';
import 'serial_anchor_note.dart';
import 'serial_history_panel.dart';

/// The whole on-site ticket: customer, product and issue, purchase and warranty,
/// where to go, and (for a new ticket) who goes when and whether the customer is
/// told. Used for creating a ticket and for editing one. Pops `true` once saved.
class OnsiteTicketFormScreen extends StatefulWidget {
  const OnsiteTicketFormScreen({super.key, this.job, this.engineers = const [], this.contacts = const [], this.products = const []});

  /// The ticket being edited; null for a new one.
  final Map<String, dynamic>? job;

  /// What the pickers offer (the firm's engineers, contacts and product catalogue). Any may be empty.
  final List<Map<String, dynamic>> engineers;
  final List<Map<String, dynamic>> contacts;
  final List<Map<String, dynamic>> products;

  @override
  State<OnsiteTicketFormScreen> createState() => _OnsiteTicketFormScreenState();
}

class _OnsiteTicketFormScreenState extends State<OnsiteTicketFormScreen> {
  late final TicketDraft _d = widget.job == null ? TicketDraft() : TicketDraft.fromJob(widget.job!);
  bool get _editing => widget.job != null;

  late final _name = TextEditingController(text: _d.customerName);
  late final _phone = TextEditingController(text: _d.customerPhone);
  late final _altPhone = TextEditingController(text: _d.alternatePhone);
  late final _address = TextEditingController(text: _d.address);
  late final _pincode = TextEditingController(text: _d.pincode);
  late final _product = TextEditingController(text: _d.productName);
  late final _model = TextEditingController(text: _d.model);
  late final _serial = TextEditingController(text: _d.serial);
  late final _problem = TextEditingController(text: _d.problem);
  late final _biller = TextEditingController(text: _d.biller);
  late final _landmark = TextEditingController(text: _d.landmark);
  late final _mapLink = TextEditingController(text: _d.mapLink);
  late final _contactName = TextEditingController(text: _d.contactName);
  late final _contactPhone = TextEditingController(text: _d.contactPhone);
  late final _assignNotes = TextEditingController(text: _d.assignmentNotes);

  // The same inline search as the RMA form: type, tap a match, it collapses to a "selected" row.
  final _customerQuery = TextEditingController();
  final _productQuery = TextEditingController();
  String? _contactId;
  String? _productId;
  bool _customerSearchOpen = false;
  bool _productSearchOpen = false;

  /// The person to ask for on site is the customer unless someone else is entered: it follows the
  /// customer's name and phone until the contact fields are edited by hand.
  late bool _contactTouched = () {
    final name = _d.contactName.trim(), phone = _d.contactPhone.trim();
    return (name.isNotEmpty || phone.isNotEmpty) && (name != _d.customerName.trim() || phone != _d.customerPhone.trim());
  }();

  List<UploadedPhoto> _invoice = [];
  bool _uploading = false;
  bool _saving = false;

  // Until the server says otherwise the customer is messaged (when the firm has WhatsApp on); the server decides.
  bool _whatsappKnown = false;
  bool _whatsappOn = true;
  String _whatsappNote = '';

  List<Map<String, dynamic>> _duplicates = [];
  Timer? _dupTimer;

  // What the system already knows about the serial typed (earlier jobs, replacement unit, warranty carry-over).
  SerialHistory? _history;
  String _historySerial = '';
  bool _historyLoading = false;
  Timer? _historyTimer;
  int _historyCall = 0;

  /// The purchase date the person typed, kept while a carry-over locks the field to the original purchase.
  DateTime? _typedPurchaseDate;

  /// The original purchase date this unit's warranty counts from, when it replaced the customer's earlier unit.
  DateTime? get _carryDate => _history?.carryOverDate;

  /// The serial's purchase-date anchor (null while unknown, or when the firm has it off).
  SerialAnchor? _anchor;

  /// The date the server fixes for this serial (anchor first, then a carry-over), else null: the field is typed.
  DateTime? get _lockedDate => _anchor != null && _anchor!.readOnly ? _anchor!.purchaseDate : _carryDate;

  bool get _isOffice {
    final role = context.read<AppSession>().user?.role;
    return role == 'firmAdmin' || role == 'employee' || role == 'branchManager';
  }

  /// The firm's own office can choose which service center takes the ticket; a center's manager cannot.
  bool get _isFirmStaff {
    final role = context.read<AppSession>().user?.role;
    return role == 'firmAdmin' || role == 'employee';
  }

  // Which service center handles a new ticket: null is the firm's own engineers.
  String? _branchId;
  List<CenterOption> _centers = [];
  Timer? _centersTimer;
  String _centersPincode = '';

  CenterOption? get _pickedCenter => _branchId == null ? null : _centers.where((c) => c.id == _branchId).firstOrNull;

  /// Engineers of the chosen team (a center's, or the firm's own); everyone for a center's manager.
  List<Map<String, dynamic>> get _activeEngineers {
    final active = widget.engineers.where((e) => '${e['status'] ?? 'active'}' == 'active');
    if (!_isFirmStaff) return active.toList();
    return active.where((e) {
      final team = '${e['branchId'] ?? ''}';
      return _branchId == null ? team.isEmpty : team == _branchId;
    }).toList();
  }

  @override
  void initState() {
    super.initState();
    if (_d.invoiceUrl.isNotEmpty) _invoice = [UploadedPhoto(_d.invoiceUrl)];
    // An older ticket has no contact person: start from the customer.
    if (_editing && _contactName.text.isEmpty && _contactPhone.text.isEmpty) {
      _contactName.text = _name.text;
      _contactPhone.text = _phone.text;
    }
    _name.addListener(_followCustomer);
    _phone.addListener(_followCustomer);
    _product.addListener(_forgetPickedProduct);
    _model.addListener(_forgetPickedProduct);
    _loadOptions();
    if (!_editing && _isFirmStaff) {
      _loadCenters();
      _pincode.addListener(_scheduleCenters);
    }
    _phone.addListener(_scheduleDuplicateCheck);
    _serial.addListener(_scheduleDuplicateCheck);
    _scheduleDuplicateCheck();
    _typedPurchaseDate = _d.purchaseDate;
    _phone.addListener(_scheduleHistory);
    _serial.addListener(_scheduleHistory);
    _scheduleHistory();
  }

  @override
  void dispose() {
    _dupTimer?.cancel();
    _historyTimer?.cancel();
    _centersTimer?.cancel();
    _customerQuery.dispose();
    _productQuery.dispose();
    for (final c in [_name, _phone, _altPhone, _address, _pincode, _product, _model, _serial, _problem, _biller, _landmark, _mapLink, _contactName, _contactPhone, _assignNotes]) {
      c.dispose();
    }
    super.dispose();
  }

  /// Copies what was typed into the draft (the source of truth for validation and the request).
  void _sync() {
    _d
      ..customerName = _name.text
      ..customerPhone = _phone.text
      ..alternatePhone = _altPhone.text
      ..address = _address.text
      ..pincode = _pincode.text
      ..productName = _product.text
      ..model = _model.text
      ..serial = _serial.text
      ..problem = _problem.text
      ..biller = _biller.text
      ..landmark = _landmark.text
      ..mapLink = _mapLink.text
      ..contactName = _contactName.text
      ..contactPhone = _contactPhone.text
      ..assignmentNotes = _assignNotes.text
      ..invoiceUrl = _invoice.isEmpty ? '' : _invoice.first.url;
  }

  void _followCustomer() {
    if (_contactTouched) return;
    if (_contactName.text != _name.text) _contactName.text = _name.text;
    if (_contactPhone.text != _phone.text) _contactPhone.text = _phone.text;
  }

  void _sameAsCustomer() {
    setState(() => _contactTouched = false);
    _followCustomer();
  }

  /// Typing over the product name or model means it is no longer the catalogue product that was tapped.
  void _forgetPickedProduct() {
    final picked = _pickedProduct;
    if (picked == null) return;
    if ('${picked['name'] ?? ''}' != _product.text || '${picked['modelNo'] ?? ''}' != _model.text) setState(() => _productId = null);
  }

  Map<String, dynamic>? get _pickedProduct => _productId == null ? null : widget.products.where((p) => recordId(p) == _productId).firstOrNull;

  /// The warranty months the product list has for the chosen (or typed) product; the server uses the same rule.
  int? get _catalogueMonths {
    String norm(Object? v) => '${v ?? ''}'.trim().toLowerCase();
    final byName = widget.products.where((p) => norm(p['name']) == norm(_product.text));
    final hit = _pickedProduct ?? byName.where((p) => norm(p['modelNo']) == norm(_model.text)).firstOrNull ?? byName.firstOrNull;
    final w = hit?['warranty'];
    if (w is num) return w.toInt();
    final suggested = widget.job?['suggestedWarrantyMonths'];
    return suggested is num ? suggested.toInt() : null;
  }

  Future<void> _loadOptions() async {
    if (_editing) return;
    try {
      final res = await context.read<AppSession>().api.request('GET', '/api/on-site/requests/options');
      final data = res.data;
      if (!mounted || data is! Map) return;
      setState(() {
        _whatsappKnown = true;
        _whatsappOn = data['whatsappEnabled'] == true;
        _whatsappNote = '${data['whatsappNote'] ?? ''}';
      });
    } catch (_) {
      // Only a note about WhatsApp; the ticket can be saved without it.
    }
  }

  /// Service centers to offer; once a 6-digit pincode is typed, the ones that serve it come first.
  Future<void> _loadCenters() async {
    final pin = RegExp(r'^\d{6}$').hasMatch(_pincode.text.trim()) ? _pincode.text.trim() : '';
    _centersPincode = pin;
    try {
      final res = await context.read<AppSession>().api.request('GET', '/api/on-site/branches/options${pin.isEmpty ? '' : '?pincode=$pin'}');
      if (!mounted || pin != _centersPincode) return;
      setState(() => _centers = centerOptionsFromResponse(res.data));
    } catch (_) {
      // Only a convenience; the ticket can still go to the firm's own engineers.
    }
  }

  void _scheduleCenters() {
    _centersTimer?.cancel();
    final pin = RegExp(r'^\d{6}$').hasMatch(_pincode.text.trim()) ? _pincode.text.trim() : '';
    if (pin == _centersPincode) return;
    _centersTimer = Timer(const Duration(milliseconds: 500), _loadCenters);
  }

  void _scheduleDuplicateCheck() {
    _dupTimer?.cancel();
    final phone = isValidPhone10(_phone.text) ? _phone.text.trim() : '';
    final serial = _serial.text.trim().length >= 3 ? _serial.text.trim() : '';
    if (phone.isEmpty && serial.isEmpty) {
      if (_duplicates.isNotEmpty) setState(() => _duplicates = []);
      return;
    }
    _dupTimer = Timer(const Duration(milliseconds: 500), () async {
      try {
        final res = await context.read<AppSession>().api.request('GET', '/api/on-site/requests/duplicates', query: {
          'phone': phone,
          'serial': serial,
          if (widget.job != null) 'excludeId': recordId(widget.job!),
        });
        final list = res.data is Map ? (res.data['duplicates'] as List? ?? const []) : const [];
        if (mounted) setState(() => _duplicates = [for (final r in list) Map<String, dynamic>.from(r as Map)]);
      } catch (_) {
        // A warning only; never in the way.
      }
    });
  }

  /// Shows [h] and keeps the purchase date in step: locked to the original purchase while a carry-over applies,
  /// back to what was typed when it stops applying.
  void _setHistory(SerialHistory? h) {
    final before = _lockedDate;
    _history = h;
    _syncLock(before);
  }

  void _setAnchor(SerialAnchor? a) {
    final before = _lockedDate;
    _anchor = a;
    _d.purchaseDateRequired = a != null && a.requiresDate;
    _syncLock(before);
  }

  void _syncLock(DateTime? before) {
    final after = _lockedDate;
    if (after != null) {
      _d.purchaseDate = after;
    } else if (before != null) {
      _d.purchaseDate = _typedPurchaseDate;
    }
  }

  void _scheduleHistory() {
    _historyTimer?.cancel();
    final serial = _serial.text.trim();
    if (serial.length < 3) {
      _historyCall++;
      _historySerial = '';
      if (_history != null || _anchor != null || _historyLoading) {
        if (_anchor != null) _setAnchor(null);
        setState(() {
          _historyLoading = false;
          _setAnchor(null);
          _setHistory(null);
        });
      }
      return;
    }
    // A different serial makes what is shown stale at once; a phone change keeps it until the new answer.
    final serialChanged = serial.toLowerCase() != _historySerial.toLowerCase();
    if (serialChanged && (_history != null || _anchor != null)) {
      setState(() {
        _setAnchor(null);
        _setHistory(null);
      });
    }
    if (!_historyLoading) setState(() => _historyLoading = true);
    final phone = isValidPhone10(_phone.text) ? _phone.text.trim() : '';
    final call = ++_historyCall;
    _historyTimer = Timer(const Duration(milliseconds: 500), () async {
      try {
        final api = context.read<AppSession>().api;
        final anchorFuture = fetchSerialAnchor(api, serial: serial, jobKind: 'on_site', jobId: widget.job == null ? null : recordId(widget.job!), enabled: context.read<AppSession>().moduleOn('serial-anchors'));
        final res = await api.request('GET', '/api/on-site/serial-history', query: {
          'serial': serial,
          'phone': phone,
          if (widget.job != null) 'excludeId': recordId(widget.job!),
        });
        if (!mounted || call != _historyCall) return;
        final h = SerialHistory.fromJson(res.data is Map ? (res.data as Map)['history'] : null);
        final anchor = await anchorFuture ?? h.anchor;
        if (!mounted || call != _historyCall) return;
        setState(() {
          _historySerial = serial;
          _historyLoading = false;
          _setAnchor(anchor);
          _setHistory(h);
        });
      } catch (_) {
        // Only a hint; never in the way.
        if (mounted && call == _historyCall) setState(() => _historyLoading = false);
      }
    });
  }

  // ---------------------------------------------------------------- pickers

  void _chooseCustomer(Map<String, dynamic> c) {
    setState(() {
      _contactId = recordId(c);
      _customerSearchOpen = false;
      _customerQuery.clear();
      _name.text = '${c['name'] ?? _name.text}';
      _phone.text = '${c['phone'] ?? _phone.text}';
      if ('${c['address'] ?? ''}'.isNotEmpty) _address.text = '${c['address']}';
    });
    _followCustomer();
  }

  /// Nobody matched what was typed: it becomes the new customer's name and/or phone in the fields below.
  void _useTypedAsNewCustomer() {
    final read = newContactFromText(_customerQuery.text);
    setState(() {
      _contactId = null;
      _customerQuery.clear();
      if (read.name.isNotEmpty) _name.text = read.name;
      if (read.phone.isNotEmpty) _phone.text = read.phone;
    });
    _followCustomer();
  }

  void _chooseProduct(Map<String, dynamic> p) {
    setState(() {
      _product.text = '${p['name'] ?? _product.text}';
      _model.text = '${p['modelNo'] ?? _model.text}';
      _productId = recordId(p);
      _productSearchOpen = false;
      _productQuery.clear();
    });
  }

  Future<void> _pickCenter() async {
    final items = <Map<String, dynamic>>[
      {'id': '', 'name': "Firm's own engineers", 'sub': 'Not sent to a service center'},
      for (final c in _centers) {'id': c.id, 'name': c.suggestedReason != null ? '★ ${c.name}' : c.name, 'sub': [c.suggestedReason ?? '', c.city ?? '', c.code ?? ''].where((e) => e.isNotEmpty).join(' · ')},
    ];
    final picked = await _pickFrom(
      title: 'Handled by',
      hint: 'Service center',
      items: items,
      match: (e, q) => '${e['name']} ${e['sub']}'.toLowerCase().contains(q),
      title1: (e) => '${e['name'] ?? ''}',
      title2: (e) => '${e['sub'] ?? ''}',
    );
    if (picked == null) return;
    final id = '${picked['id']}';
    final next = id.isEmpty ? null : id;
    if (next == _branchId) return;
    // The engineers on offer are the new team's, so the one chosen for the old team no longer applies.
    setState(() {
      _branchId = next;
      _d.engineerId = null;
      _d.visitDate = null;
    });
  }

  Future<void> _pickEngineer() async {
    final picked = await _pickFrom(
      title: 'Assign an engineer',
      hint: 'Engineer name',
      items: _activeEngineers,
      match: (e, q) => '${e['name']} ${e['area']}'.toLowerCase().contains(q),
      title1: (e) => '${e['name'] ?? ''}',
      title2: (e) => '${e['area'] ?? ''}',
    );
    if (picked == null) return;
    setState(() => _d.engineerId = recordId(picked));
  }

  /// A searchable list in a bottom sheet; resolves to the tapped item.
  Future<Map<String, dynamic>?> _pickFrom({
    required String title,
    required String hint,
    required List<Map<String, dynamic>> items,
    required bool Function(Map<String, dynamic> item, String query) match,
    required String Function(Map<String, dynamic>) title1,
    required String Function(Map<String, dynamic>) title2,
  }) {
    // Not disposed here: the sheet is still on screen while it animates away after it resolves.
    final query = TextEditingController();
    return showScSheet<Map<String, dynamic>>(
      context,
      title: title,
      child: StatefulBuilder(builder: (context, setInner) {
        final q = query.text.trim().toLowerCase();
        final shown = (q.isEmpty ? items : items.where((i) => match(i, q))).take(40).toList();
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ScSearchBar(controller: query, hint: hint, onChanged: (_) => setInner(() {})),
            const SizedBox(height: 10),
            if (shown.isEmpty) const Padding(padding: EdgeInsets.symmetric(vertical: 18), child: Text('Nothing matches.', style: TextStyle(fontSize: 13))),
            for (final i in shown)
              Material(
                type: MaterialType.transparency,
                child: ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(title1(i), style: const TextStyle(fontSize: 14)),
                  subtitle: title2(i).isEmpty ? null : Text(title2(i), style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.55))),
                  onTap: () => Navigator.of(context).pop(i),
                ),
              ),
          ],
        );
      }),
    );
  }

  Future<void> _pickDate({required DateTime? current, required DateTime first, required DateTime last, required ValueChanged<DateTime> onPicked}) async {
    final ist = istToday();
    final now = DateTime(ist.year, ist.month, ist.day);
    final initial = current ?? (now.isBefore(first) ? first : (now.isAfter(last) ? last : now));
    final picked = await showDatePicker(context: context, initialDate: initial, firstDate: first, lastDate: last);
    if (picked != null) setState(() => onPicked(DateTime.utc(picked.year, picked.month, picked.day)));
  }

  // ---------------------------------------------------------------- saving

  Future<void> _save() async {
    _sync();
    final problem = _d.problemWith();
    if (problem != null) {
      context.read<AppSession>().showToast(problem, error: true);
      return;
    }
    final session = context.read<AppSession>();
    setState(() => _saving = true);
    try {
      final body = _d.toBody(editing: _editing);
      if (!_editing && _isFirmStaff && _branchId != null) body['branchId'] = _branchId;
      if (_editing) {
        await session.api.request('PATCH', '/api/on-site/requests/${recordId(widget.job!)}', body: body);
        session.showToast('On-site request updated.');
      } else {
        final res = await session.api.request('POST', '/api/on-site/requests', body: body);
        final data = res.data is Map ? res.data as Map : const {};
        final parts = <String>['Ticket ${data['ticketId'] ?? ''} saved.'];
        if (data['assigned'] == true) parts.add('Engineer assigned.');
        if (data['notificationSent'] == true) {
          parts.add('Customer notified on WhatsApp.');
        } else if ('${data['notificationReason'] ?? ''}'.isNotEmpty) {
          parts.add('${data['notificationReason']}');
        }
        session.showToast(parts.join(' '));
        if ('${data['assignmentError'] ?? ''}'.isNotEmpty) {
          session.showToast("Engineer not assigned: ${data['assignmentError']} Use Assign from the ticket.", error: true);
        }
      }
      if (mounted) Navigator.of(context).pop(true);
    } catch (e) {
      session.showToast(friendlyError(e), error: true);
      // A timed-out create may have been saved: go back to the (refreshed) list instead of leaving
      // the form ready to submit a duplicate.
      if (e is TimeoutException && !_editing && mounted) Navigator.of(context).pop(true);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  // ---------------------------------------------------------------- view

  @override
  Widget build(BuildContext context) {
    final fmt = DateFormat('d MMM yyyy');
    final catalogueMonths = _catalogueMonths;
    final hint = warrantyHint(_d.purchaseDate, catalogueMonths);
    final engineer = _d.engineerId == null ? null : widget.engineers.where((e) => recordId(e) == _d.engineerId).firstOrNull;
    final phoneKnown = widget.contacts.any((c) => isValidPhone10(_phone.text) && localPhoneDigits('${c['phone']}') == localPhoneDigits(_phone.text));
    final busy = _saving || _uploading;

    return Scaffold(
      appBar: AppHeader(title: _editing ? 'Edit request' : 'New on-site request', subtitle: _editing ? '${widget.job!['ticketId'] ?? ''}' : null),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 28),
        children: [
          if (_duplicates.isNotEmpty) ...[
            _DuplicateWarning(duplicates: _duplicates),
            const SizedBox(height: 14),
          ],

          // ---- customer
          const SectionLabel('Customer'),
          if (!_editing && widget.contacts.isNotEmpty) ...[
            _customerPicker(),
            const SizedBox(height: 12),
          ],
          ScField(label: 'Customer name *', controller: _name, onChanged: (_) => setState(() {})),
          const SizedBox(height: 12),
          ScField(label: 'Phone *', controller: _phone, keyboardType: TextInputType.phone, onChanged: (_) => setState(() {})),
          const SizedBox(height: 12),
          ScField(label: 'Alternate phone', controller: _altPhone, keyboardType: TextInputType.phone),
          const SizedBox(height: 12),
          ScField(label: 'Address *', controller: _address, maxLines: 3),
          const SizedBox(height: 12),
          ScField(label: 'Pincode', controller: _pincode, keyboardType: TextInputType.number),
          if (!_editing && isValidPhone10(_phone.text) && !phoneKnown)
            CheckboxListTile(
              value: _d.saveContact,
              onChanged: (v) => setState(() => _d.saveContact = v ?? false),
              contentPadding: EdgeInsets.zero,
              controlAffinity: ListTileControlAffinity.leading,
              dense: true,
              title: const Text('Save this customer to Contacts', style: TextStyle(fontSize: 13.5)),
            ),

          // ---- product and issue
          const SizedBox(height: 22),
          const SectionLabel('Product & issue'),
          if (widget.products.isNotEmpty) ...[
            _productPicker(),
            const SizedBox(height: 12),
          ],
          ScField(label: 'Product *', controller: _product),
          const SizedBox(height: 12),
          ScField(label: 'Model', controller: _model),
          const SizedBox(height: 12),
          ScField(label: 'Serial number', controller: _serial, monospace: true, scan: true),
          SerialHistoryPanel(history: _history, loading: _historyLoading, phoneGiven: isValidPhone10(_phone.text), anchor: _anchor),
          const SizedBox(height: 14),
          _ChoiceGroup(label: 'Type of visit', choices: serviceTypes, value: _d.serviceType, onChanged: (v) => setState(() => _d.serviceType = v)),
          const SizedBox(height: 14),
          _ChoiceGroup(label: 'Issue category', choices: issueCategories, value: _d.issueCategory, allowNone: true, onChanged: (v) => setState(() => _d.issueCategory = v)),
          const SizedBox(height: 14),
          _ChoiceGroup(label: 'Priority', choices: priorities, value: _d.priority, urgentRed: true, onChanged: (v) => setState(() => _d.priority = v)),
          const SizedBox(height: 14),
          ScField(label: 'Reported issue *', controller: _problem, maxLines: 3),

          // ---- purchase and warranty
          const SizedBox(height: 22),
          const SectionLabel('Purchase & warranty'),
          Text(
            _anchor?.dateMandatory ?? false
                ? "Required for this serial number. The warranty period comes from your product list."
                : 'Optional, but the engineer\'s warranty check then starts filled in. The warranty period comes from your product list.',
            style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5)),
          ),
          const SizedBox(height: 10),
          _DateTile(
            label: _anchor?.dateMandatory ?? false ? (_lockedDate != null ? 'Purchase date (locked)' : 'Purchase date *') : 'Purchase date',
            value: _d.purchaseDate == null ? null : fmt.format(_d.purchaseDate!),
            onTap: _lockedDate != null ? null : () => _pickDate(current: _d.purchaseDate, first: DateTime(istToday().year - 15), last: DateTime(istToday().year, istToday().month, istToday().day), onPicked: (d) => _d.purchaseDate = _typedPurchaseDate = d),
            onClear: _d.purchaseDate == null || _lockedDate != null ? null : () => setState(() => _d.purchaseDate = _typedPurchaseDate = null),
          ),
          SerialAnchorNote(
            anchor: _anchor,
            onCorrected: (fresh) => setState(() {
              _setAnchor(fresh);
              if (fresh.purchaseDate != null) _d.purchaseDate = _typedPurchaseDate = fresh.purchaseDate;
            }),
          ),
          if (_carryDate != null && !(_anchor?.readOnly ?? false)) ...[
            const SizedBox(height: 4),
            Text('Locked: this unit replaced ${_history!.replacedSerial.isEmpty ? 'an earlier unit' : _history!.replacedSerial}, so the warranty counts from the original purchase.', style: const TextStyle(fontSize: 11.5, color: AppColors.accent)),
          ],
          const SizedBox(height: 12),
          ScField(label: 'Biller name', controller: _biller),
          const SizedBox(height: 12),
          PhotoField(
            label: 'Invoice photo',
            hint: 'Optional. The whole invoice, with the date readable.',
            photos: _invoice,
            onChanged: (l) => setState(() => _invoice = l),
            onBusy: (b) => setState(() => _uploading = b),
          ),
          if (hint != null) ...[
            const SizedBox(height: 10),
            Text(
              '${hint.ended ? 'Warranty ended on' : 'Under warranty until'} ${fmt.format(hint.expires)} ($catalogueMonths months, from your product list).',
              style: TextStyle(fontSize: 12.5, color: hint.ended ? AppColors.warning : AppColors.success),
            ),
            Text('The engineer still checks the product itself.', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5))),
          ],

          // ---- site
          const SizedBox(height: 22),
          const SectionLabel('Site details'),
          Text('Helps the engineer find the place and know who to ask for.', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5))),
          const SizedBox(height: 10),
          ScField(label: 'Landmark', controller: _landmark, hint: 'e.g. Opposite the temple, blue gate'),
          const SizedBox(height: 12),
          ScField(label: 'Map link', controller: _mapLink, keyboardType: TextInputType.url, hint: 'https://maps.google.com/…'),
          const SizedBox(height: 12),
          ScField(label: 'On-site contact person', controller: _contactName, hint: 'Who to ask for', onChanged: (_) => setState(() => _contactTouched = true)),
          const SizedBox(height: 12),
          ScField(label: 'On-site contact phone', controller: _contactPhone, keyboardType: TextInputType.phone, onChanged: (_) => setState(() => _contactTouched = true)),
          const SizedBox(height: 6),
          Text('The on-site contact is the customer unless you change it: enter someone else if another person will be there.', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5))),
          if (_contactTouched)
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton(onPressed: _sameAsCustomer, style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap), child: const Text('Same as customer', style: TextStyle(fontSize: 12, color: AppColors.accent))),
            ),
          const SizedBox(height: 14),
          _ChoiceGroup(label: 'Preferred time slot', choices: timeSlots, value: _d.timeSlot, onChanged: (v) => setState(() => _d.timeSlot = v)),

          // ---- assign now (new tickets, office only)
          if (!_editing && _isOffice) ...[
            const SizedBox(height: 22),
            const SectionLabel('Assign now'),
            Text('Optional. Leave it and pick an engineer from the ticket afterwards.', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5))),
            const SizedBox(height: 10),
            if (_isFirmStaff && _centers.isNotEmpty) ...[
              _DateTile(
                label: 'Handled by',
                value: _pickedCenter?.name ?? "Firm's own engineers",
                icon: PhosphorIconsRegular.buildings,
                onTap: _pickCenter,
                onClear: _branchId == null ? null : () => setState(() { _branchId = null; _d.engineerId = null; _d.visitDate = null; }),
              ),
              const SizedBox(height: 4),
              Text(
                _pickedCenter == null
                    ? (_centersPincode.isNotEmpty && _centers.any((c) => c.suggestedReason != null)
                        ? 'A service center serves $_centersPincode — tap to send the ticket there.'
                        : 'Tap to send this ticket to one of your on-site service centers.')
                    : 'The ticket goes to ${_pickedCenter!.name}; pick one of its engineers below, or leave it for the center to assign.',
                style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5)),
              ),
              const SizedBox(height: 12),
            ],
            if (_activeEngineers.isEmpty)
              Text(_branchId == null ? 'No engineers to choose from.' : 'This service center has no active engineers yet; it can assign one itself.', style: TextStyle(fontSize: 12.5, color: AppColors.textMuted(0.55)))
            else ...[
              _DateTile(
                label: 'Engineer',
                value: engineer == null ? null : '${engineer['name'] ?? ''}',
                placeholder: 'Assign later',
                icon: PhosphorIconsRegular.userCircle,
                onTap: _pickEngineer,
                onClear: engineer == null ? null : () => setState(() { _d.engineerId = null; _d.visitDate = null; }),
              ),
              if (engineer != null) ...[
                const SizedBox(height: 12),
                _DateTile(
                  label: 'Visit date',
                  value: _d.visitDate == null ? null : '${fmt.format(_d.visitDate!)} · ${choiceLabel(timeSlots, _d.timeSlot).split(' (').first}',
                  onTap: () => _pickDate(current: _d.visitDate, first: DateTime.now(), last: DateTime.now().add(const Duration(days: 365)), onPicked: (d) => _d.visitDate = d),
                  onClear: _d.visitDate == null ? null : () => setState(() => _d.visitDate = null),
                ),
                const SizedBox(height: 4),
                Text('The visit time follows the preferred time slot above.', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5))),
                const SizedBox(height: 12),
                ScField(label: 'Note for the engineer', controller: _assignNotes, hint: 'Optional'),
              ],
            ],
          ],

          // ---- message to the customer (new tickets)
          if (!_editing) ...[
            const SizedBox(height: 22),
            const SectionLabel('Message to the customer'),
            CheckboxListTile(
              value: _d.notifyCustomer && _whatsappOn,
              onChanged: _whatsappOn ? (v) => setState(() => _d.notifyCustomer = v ?? false) : null,
              contentPadding: EdgeInsets.zero,
              controlAffinity: ListTileControlAffinity.leading,
              dense: true,
              title: const Text('Send a WhatsApp confirmation', style: TextStyle(fontSize: 13.5)),
              subtitle: Text(
                !_whatsappKnown
                    ? (_d.notifyCustomer ? 'The customer is messaged if WhatsApp is on for this firm.' : "The customer won't be messaged.")
                    : !_whatsappOn
                        ? "${_whatsappNote.isEmpty ? 'WhatsApp is off for this firm.' : _whatsappNote} The customer won't be messaged."
                        : (_d.notifyCustomer
                            ? '${_name.text.trim().isEmpty ? 'The customer' : _name.text.trim()} will get their ticket number on ${_phone.text.trim().isEmpty ? 'their number' : _phone.text.trim()}${engineer != null ? ', then who is coming and their number' : ''}.'
                            : "The customer won't be messaged."),
                style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5)),
              ),
            ),
          ],

          const SizedBox(height: 22),
          ScButton(
            label: _saving ? 'Saving…' : (_editing ? 'Save changes' : 'Create ticket'),
            icon: PhosphorIconsRegular.checkCircle,
            expand: true,
            onTap: busy ? null : _save,
          ),
        ],
      ),
    );
  }

  /// Search the firm's customers: type a name or phone, tap a match, and it collapses into a "selected" row.
  Widget _customerPicker() {
    final selected = _contactId == null ? null : widget.contacts.where((c) => recordId(c) == _contactId).firstOrNull;
    if (selected != null && !_customerSearchOpen) {
      return ScListRow(
        title: '${selected['name'] ?? ''}',
        sub: '${selected['phone'] ?? ''}',
        tag: const Text('Change', style: TextStyle(fontSize: 11.5, color: AppColors.accent)),
        icon: PhosphorIconsRegular.addressBook,
        meta: '',
        onTap: () => setState(() => _customerSearchOpen = true),
      );
    }
    final q = _customerQuery.text.trim();
    final matches = q.isEmpty ? const <Map<String, dynamic>>[] : widget.contacts.where((c) => c['type'] != 'dealer' && contactMatches(c, q)).take(20).toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ScSearchBar(controller: _customerQuery, hint: 'Search an existing customer by name or phone', onChanged: (_) => setState(() {})),
        if (q.isNotEmpty) ...[
          const SizedBox(height: 8),
          if (matches.isEmpty)
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton.icon(
                onPressed: _useTypedAsNewCustomer,
                icon: const Icon(PhosphorIconsRegular.userPlus, size: 16, color: AppColors.accent),
                label: Text('No match: add "$q" as a new customer', style: const TextStyle(fontSize: 12.5, color: AppColors.accent)),
              ),
            )
          else
            ...matches.map((c) => Padding(
                  padding: const EdgeInsets.only(bottom: 7),
                  child: ScListRow(
                    title: '${c['name'] ?? ''}',
                    sub: '${c['phone'] ?? ''}',
                    tag: Icon(PhosphorIconsRegular.checkCircle, size: 17, color: AppColors.textMuted(0.37)),
                    icon: PhosphorIconsRegular.addressBook,
                    meta: '',
                    onTap: () => _chooseCustomer(c),
                  ),
                )),
        ],
      ],
    );
  }

  /// Search the product list by name or model; picking one fills the name and model (and gives the warranty period).
  Widget _productPicker() {
    final selected = _pickedProduct;
    if (selected != null && !_productSearchOpen) {
      return ScListRow(
        title: '${selected['name'] ?? ''}',
        sub: '${selected['modelNo'] ?? ''}${'${selected['companyName'] ?? ''}'.isEmpty ? '' : ' · ${selected['companyName']}'}',
        tag: const Text('Change', style: TextStyle(fontSize: 11.5, color: AppColors.accent)),
        icon: PhosphorIconsRegular.package,
        meta: '',
        onTap: () => setState(() => _productSearchOpen = true),
      );
    }
    final q = _productQuery.text.trim().toLowerCase();
    final matches = q.isEmpty ? const <Map<String, dynamic>>[] : widget.products.where((p) => '${p['modelNo'] ?? ''}'.toLowerCase().contains(q) || '${p['name'] ?? ''}'.toLowerCase().contains(q)).take(20).toList();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ScSearchBar(controller: _productQuery, hint: 'Search your products by name or model', onChanged: (_) => setState(() {})),
        if (q.isNotEmpty) ...[
          const SizedBox(height: 8),
          if (matches.isEmpty)
            Padding(padding: const EdgeInsets.symmetric(vertical: 6), child: Text('No matching product: type it in below.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.5))))
          else
            ...matches.map((p) => Padding(
                  padding: const EdgeInsets.only(bottom: 7),
                  child: ScListRow(
                    title: '${p['name'] ?? ''}',
                    sub: '${p['modelNo'] ?? ''}${'${p['companyName'] ?? ''}'.isEmpty ? '' : ' · ${p['companyName']}'}',
                    tag: Icon(PhosphorIconsRegular.checkCircle, size: 17, color: AppColors.textMuted(0.37)),
                    icon: PhosphorIconsRegular.package,
                    meta: '',
                    onTap: () => _chooseProduct(p),
                  ),
                )),
        ],
      ],
    );
  }
}

/// A row of tappable options: one is chosen. With [allowNone] tapping the chosen one clears it.
class _ChoiceGroup extends StatelessWidget {
  const _ChoiceGroup({required this.label, required this.choices, required this.value, required this.onChanged, this.allowNone = false, this.urgentRed = false});
  final String label;
  final List<Choice> choices;
  final String value;
  final ValueChanged<String> onChanged;
  final bool allowNone;
  final bool urgentRed;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.65))),
        const SizedBox(height: 7),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final c in choices)
              Material(
                type: MaterialType.transparency,
                child: InkWell(
                  onTap: () => onChanged(allowNone && c.value == value ? '' : c.value),
                  borderRadius: BorderRadius.circular(20),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                    decoration: BoxDecoration(
                      border: Border.all(color: c.value == value ? (urgentRed && c.value == 'urgent' ? AppColors.dangerText : AppColors.accent) : AppColors.divider),
                      borderRadius: BorderRadius.circular(20),
                    ),
                    child: Text(c.label, style: TextStyle(fontSize: 12, color: c.value == value ? (urgentRed && c.value == 'urgent' ? AppColors.dangerText : AppColors.accent) : AppColors.text)),
                  ),
                ),
              ),
          ],
        ),
      ],
    );
  }
}

/// A tappable box that shows a picked value (a date, an engineer) with a way to clear it.
class _DateTile extends StatelessWidget {
  const _DateTile({required this.label, required this.value, this.onTap, this.onClear, this.placeholder = 'Select the date', this.icon = PhosphorIconsRegular.calendarBlank});
  final String label;
  final String? value;
  final String placeholder;
  final IconData icon;
  final VoidCallback? onTap;
  final VoidCallback? onClear;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.65))),
        const SizedBox(height: 6),
        Material(
          type: MaterialType.transparency,
          child: InkWell(
            onTap: onTap,
            borderRadius: BorderRadius.circular(AppRadius.md),
            child: Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 13),
              decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.divider)),
              child: Row(
                children: [
                  Expanded(child: Text(value ?? placeholder, style: TextStyle(fontSize: 14.5, color: value == null ? AppColors.textMuted(0.4) : AppColors.text))),
                  if (onClear != null)
                    GestureDetector(onTap: onClear, child: Padding(padding: const EdgeInsets.only(right: 8), child: Icon(PhosphorIconsRegular.x, size: 16, color: AppColors.textMuted(0.6)))),
                  Icon(icon, size: 18, color: AppColors.textMuted(0.6)),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _DuplicateWarning extends StatelessWidget {
  const _DuplicateWarning({required this.duplicates});
  final List<Map<String, dynamic>> duplicates;

  @override
  Widget build(BuildContext context) {
    final forCustomer = duplicates.any((d) => (d['matchedOn'] as List?)?.contains('phone') == true);
    return Container(
      padding: const EdgeInsets.all(13),
      decoration: BoxDecoration(borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.warning.withValues(alpha: 0.5)), color: AppColors.surface),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            const Icon(PhosphorIconsRegular.warning, size: 18, color: AppColors.warning),
            const SizedBox(width: 9),
            Expanded(child: Text('Already open for this ${forCustomer ? 'customer' : 'product'}', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500, color: AppColors.warning))),
          ]),
          const SizedBox(height: 6),
          for (final d in duplicates)
            Padding(
              padding: const EdgeInsets.only(bottom: 3),
              child: Text(
                '${d['ticketId']} · ${d['customerName']}${'${d['productName']}'.isEmpty ? '' : ' · ${d['productName']}'} · ${'${d['status']}'.replaceAll('_', ' ')} (same ${((d['matchedOn'] as List?) ?? const []).join(' and ')})',
                style: TextStyle(fontSize: 11.5, height: 1.4, color: AppColors.textMuted(0.75)),
              ),
            ),
          Text('You can still save this ticket if it is a different job.', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.55))),
        ],
      ),
    );
  }
}
