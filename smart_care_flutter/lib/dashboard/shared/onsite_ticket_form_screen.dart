import 'dart:async';

import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../../core/helpers.dart';
import '../../core/onsite_ticket.dart';
import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/sheet_scaffold.dart';
import 'photo_field.dart';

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
  late final _months = TextEditingController(text: _d.warrantyMonths);
  late final _biller = TextEditingController(text: _d.biller);
  late final _landmark = TextEditingController(text: _d.landmark);
  late final _mapLink = TextEditingController(text: _d.mapLink);
  late final _contactName = TextEditingController(text: _d.contactName);
  late final _contactPhone = TextEditingController(text: _d.contactPhone);
  late final _assignNotes = TextEditingController(text: _d.assignmentNotes);

  List<UploadedPhoto> _invoice = [];
  bool _uploading = false;
  bool _saving = false;

  // Until the server says otherwise the customer is messaged (when the firm has WhatsApp on); the server decides.
  bool _whatsappKnown = false;
  bool _whatsappOn = true;
  String _whatsappNote = '';

  List<Map<String, dynamic>> _duplicates = [];
  Timer? _dupTimer;

  bool get _isOffice {
    final role = context.read<AppSession>().user?.role;
    return role == 'firmAdmin' || role == 'employee';
  }

  List<Map<String, dynamic>> get _activeEngineers => widget.engineers.where((e) => '${e['status'] ?? 'active'}' == 'active').toList();

  @override
  void initState() {
    super.initState();
    if (_d.invoiceUrl.isNotEmpty) _invoice = [UploadedPhoto(_d.invoiceUrl)];
    _loadOptions();
    _phone.addListener(_scheduleDuplicateCheck);
    _serial.addListener(_scheduleDuplicateCheck);
    _scheduleDuplicateCheck();
  }

  @override
  void dispose() {
    _dupTimer?.cancel();
    for (final c in [_name, _phone, _altPhone, _address, _pincode, _product, _model, _serial, _problem, _months, _biller, _landmark, _mapLink, _contactName, _contactPhone, _assignNotes]) {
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
      ..warrantyMonths = _months.text
      ..biller = _biller.text
      ..landmark = _landmark.text
      ..mapLink = _mapLink.text
      ..contactName = _contactName.text
      ..contactPhone = _contactPhone.text
      ..assignmentNotes = _assignNotes.text
      ..invoiceUrl = _invoice.isEmpty ? '' : _invoice.first.url;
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

  // ---------------------------------------------------------------- pickers

  Future<void> _pickCustomer() async {
    final picked = await _pickFrom(
      title: 'Find a customer',
      hint: 'Name or phone',
      items: widget.contacts.where((c) => c['type'] != 'dealer').toList(),
      match: (c, q) => '${c['name']} ${c['phone']}'.toLowerCase().contains(q) || (RegExp(r'\d').hasMatch(q) && localPhoneDigits('${c['phone']}').contains(q.replaceAll(RegExp(r'\D'), ''))),
      title1: (c) => '${c['name'] ?? ''}',
      title2: (c) => '${c['phone'] ?? ''}',
    );
    if (picked == null) return;
    setState(() {
      _name.text = '${picked['name'] ?? _name.text}';
      _phone.text = '${picked['phone'] ?? _phone.text}';
      if ('${picked['address'] ?? ''}'.isNotEmpty) _address.text = '${picked['address']}';
    });
  }

  Future<void> _pickProduct() async {
    final picked = await _pickFrom(
      title: 'Pick a product',
      hint: 'Product name or model',
      items: widget.products,
      match: (p, q) => '${p['name']} ${p['modelNo']}'.toLowerCase().contains(q),
      title1: (p) => '${p['name'] ?? ''}',
      title2: (p) => '${p['modelNo'] ?? ''}',
    );
    if (picked == null) return;
    setState(() {
      _product.text = '${picked['name'] ?? _product.text}';
      _model.text = '${picked['modelNo'] ?? _model.text}';
      final w = picked['warranty'];
      if (_months.text.trim().isEmpty && w is num) _months.text = '${w.toInt()}';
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
    final now = DateTime.now();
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
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  // ---------------------------------------------------------------- view

  @override
  Widget build(BuildContext context) {
    final fmt = DateFormat('d MMM yyyy');
    final hint = warrantyHint(_d.purchaseDate, _months.text);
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
            ScButton(label: 'Find an existing customer', icon: PhosphorIconsRegular.magnifyingGlass, kind: ScButtonKind.secondary, expand: true, onTap: _pickCustomer),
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
            ScButton(label: 'Pick from your products', icon: PhosphorIconsRegular.package, kind: ScButtonKind.secondary, expand: true, onTap: _pickProduct),
            const SizedBox(height: 12),
          ],
          ScField(label: 'Product *', controller: _product),
          const SizedBox(height: 12),
          ScField(label: 'Model', controller: _model),
          const SizedBox(height: 12),
          ScField(label: 'Serial number', controller: _serial, monospace: true, scan: true),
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
          Text('Optional, but the engineer\'s warranty check then starts filled in.', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5))),
          const SizedBox(height: 10),
          _DateTile(
            label: 'Purchase date',
            value: _d.purchaseDate == null ? null : fmt.format(_d.purchaseDate!),
            onTap: () => _pickDate(current: _d.purchaseDate, first: DateTime(DateTime.now().year - 15), last: DateTime.now(), onPicked: (d) => _d.purchaseDate = d),
            onClear: _d.purchaseDate == null ? null : () => setState(() => _d.purchaseDate = null),
          ),
          const SizedBox(height: 12),
          ScField(label: 'Warranty (months)', controller: _months, keyboardType: TextInputType.number, hint: 'e.g. 24', onChanged: (_) => setState(() {})),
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
              hint.ended ? 'Warranty ended on ${fmt.format(hint.expires)}.' : 'Under warranty until ${fmt.format(hint.expires)}.',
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
          ScField(label: 'On-site contact person', controller: _contactName, hint: 'Who to ask for'),
          const SizedBox(height: 12),
          ScField(label: 'On-site contact phone', controller: _contactPhone, keyboardType: TextInputType.phone),
          const SizedBox(height: 14),
          _ChoiceGroup(label: 'Preferred time slot', choices: timeSlots, value: _d.timeSlot, onChanged: (v) => setState(() => _d.timeSlot = v)),

          // ---- assign now (new tickets, office only)
          if (!_editing && _isOffice) ...[
            const SizedBox(height: 22),
            const SectionLabel('Assign now'),
            Text('Optional. Leave it and pick an engineer from the ticket afterwards.', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5))),
            const SizedBox(height: 10),
            if (_activeEngineers.isEmpty)
              Text('No engineers to choose from.', style: TextStyle(fontSize: 12.5, color: AppColors.textMuted(0.55)))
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
  const _DateTile({required this.label, required this.value, required this.onTap, this.onClear, this.placeholder = 'Select the date', this.icon = PhosphorIconsRegular.calendarBlank});
  final String label;
  final String? value;
  final String placeholder;
  final IconData icon;
  final VoidCallback onTap;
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
