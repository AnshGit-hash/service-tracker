import 'dart:async';

import 'package:flutter/material.dart';

import '../core/api_client.dart' show pathSeg;
import '../core/helpers.dart';
import '../core/status_forms.dart';
import '../core/status_rules.dart';
import '../dashboard/firm/firm_data.dart';
import '../theme/app_theme.dart';
import '../theme/ph_icons.dart';
import '../widgets/common.dart';
import '../widgets/sheet_scaffold.dart';
import 'edit_status_update_sheet.dart';
import 'status_form_fields.dart';

/// A status filled in for one unit and not saved yet.
class PendingChange {
  const PendingChange({required this.serialNumber, required this.newStatus, required this.details});
  final String serialNumber;
  final String newStatus;
  final Map<String, dynamic> details;

  Map<String, dynamic> toJson() => {'serialNumber': serialNumber, 'newStatus': newStatus, 'details': details};
}

/// The new status of one unit: first which one, out of those it may get now, then that status's own form.
/// Nothing is saved here; the request screen checks, asks for the OTP and saves. Null when it was closed.
///
/// [waiting] are the changes picked on other units of the RMA: the bill counts them, and a replacement unit chosen
/// there is not offered again. [onServiceChanged] gets the RMA again after an earlier entry was edited from the
/// bill; `saved` is false when that was refused or its answer never came.
Future<PendingChange?> showStatusUpdateSheet(
  BuildContext context, {
  required FirmData d,
  required Map<String, dynamic> service,
  required Map item,
  List<PendingChange> waiting = const [],
  String? subtitle,
  void Function(Map<String, dynamic> fresh, {required bool saved})? onServiceChanged,
}) {
  final serial = serialOf(item['serialNumber']);
  return showScSheet<PendingChange>(
    context,
    title: 'Update status',
    subtitle: subtitle ?? '$serial · now ${rmaStatusName(item['status'])}',
    child: _StatusUpdateForm(d: d, service: service, serialNumber: serial, waiting: [for (final w in waiting) if (serialOf(w.serialNumber) != serial) w], onServiceChanged: onServiceChanged),
  );
}

class _StatusUpdateForm extends StatefulWidget {
  const _StatusUpdateForm({required this.d, required this.service, required this.serialNumber, required this.waiting, this.onServiceChanged});
  final FirmData d;
  final Map<String, dynamic> service;
  final String serialNumber;
  final List<PendingChange> waiting;
  final void Function(Map<String, dynamic> fresh, {required bool saved})? onServiceChanged;

  @override
  State<_StatusUpdateForm> createState() => _StatusUpdateFormState();
}

class _StatusUpdateFormState extends State<_StatusUpdateForm> {
  late Map<String, dynamic> _service = widget.service;
  String? _status;

  /// One form per status, so a look at another status does not lose what was typed.
  final _forms = <String, StatusForm>{};
  CarriedForward _carriedOut = CarriedForward.nothing, _carriedBack = CarriedForward.nothing;
  String? _error;
  bool _showPayment = false;

  // Saved service centers and replacement stock. Null until loaded; typed entry stays possible when they cannot be.
  List<Map>? _centers;
  List<Map>? _stock;
  bool _stockFailed = false;

  // The bill, from the server. `_estimateOnBill` is null until the first answer.
  Map? _bill;
  bool? _estimateOnBill;
  num _estimateLeftOff = 0;
  String? _billError;
  Timer? _billTimer;
  int _billAsked = 0;

  String get _serial => widget.serialNumber;
  Map get _unit => findUnit(_service, _serial) ?? const {};
  List<Map> get _updates => (_service['statusUpdates'] as List? ?? const []).whereType<Map>().toList();
  bool get _centersOn => widget.d.session.moduleOn('service-centers');
  bool get _stockOn => widget.d.session.moduleOn('stock');
  bool get _whatsAppOn => widget.d.session.moduleOn('whatsapp-notifications');
  bool get _isClosing => _status == 'closed' || _status == 'same_day_replacement';
  StatusForm get _f => _forms[_status]!;

  @override
  void initState() {
    super.initState();
    final next = nextStatusesFor(_unit['status'], onChallan: _unit['onChallan']);
    if (next.length == 1) _choose(next.single);
  }

  @override
  void dispose() {
    _billTimer?.cancel();
    super.dispose();
  }

  void _choose(String status) {
    _status = status;
    _error = null;
    if (!_forms.containsKey(status)) {
      final form = _forms[status] = StatusForm();
      if (status == 'gone_for_service') {
        final last = prefillOutbound(form, _updates, _serial);
        _carriedOut = last.carried;
        // Typed details until the saved centers are loaded.
        form.center = readServiceCenter(last.details, const []);
        _loadCenters(form, last.details);
      }
      // Stock is offered first when there is some.
      if (_isClosing) form.fromStock = _stock?.isNotEmpty ?? false;
      if (status == 'back_from_service') _carriedBack = prefillInbound(form, _updates, _serial);
    }
    if (_isClosing) {
      _loadStock();
      _refreshBill(now: true);
    }
  }

  Future<void> _loadCenters(StatusForm form, Map? last) async {
    if (!_centersOn) return;
    final before = form.center;
    try {
      final res = await widget.d.session.api.request('GET', '/api/firm-admin/service-contacts');
      if (!mounted) return;
      final centers = normalizeItems(res.data);
      setState(() {
        _centers = centers;
        // Left alone when the operator has typed a center meanwhile.
        if (identical(form.center, before) && before.sameAs(readServiceCenter(last, const []))) {
          final known = readServiceCenter(last, centers);
          form.center = known.registered || known.name.isNotEmpty ? known : CenterValue(registered: centers.isNotEmpty);
        }
      });
    } catch (_) {
      // Typed entry only.
      if (mounted) setState(() => _centers = const []);
    }
  }

  Future<void> _loadStock() async {
    if (!_stockOn || _stock != null) return;
    _stockFailed = false;
    final taken = {for (final w in widget.waiting) '${w.details['replacementStockId'] ?? ''}'};
    try {
      final res = await widget.d.session.api.request('GET', '/api/firm-admin/replacement-stock?status=available');
      if (!mounted) return;
      setState(() {
        _stock = [
          for (final s in normalizeItems(res.data))
            if (!taken.contains(recordId(s))) {'value': recordId(s), 'label': '${s['productName'] ?? ''} · ${s['serialNumber'] ?? ''}', 'serial': '${s['serialNumber'] ?? ''}'},
        ];
        // The forms that were open before the stock was known, unless a serial was typed meanwhile.
        for (final status in const ['closed', 'same_day_replacement']) {
          final form = _forms[status];
          if (form != null && _stock!.isNotEmpty && form.newSerial.isEmpty) form.fromStock = true;
        }
      });
    } catch (_) {
      if (mounted) setState(() => _stockFailed = true);
    }
  }

  // --- Who pays, and the bill ---

  Map? get _payerUnit => _status == 'in_house_repair' || _status == 'back_from_service' ? unitWithDamage(_unit, _f) : _unit;
  FormContext get _ctx => FormContext(defaultPayer: defaultChargeTo(_payerUnit), centers: _centers ?? const [], stock: _stock ?? const [], serialNumber: _serial, estimateOnBill: _isClosing && _estimateOnBill == true);
  String get _chargeTo => _f.payer ?? _ctx.defaultPayer;

  void _changed() {
    setState(() => _error = null);
    if (_isClosing) _refreshBill();
  }

  /// Asks the server for the bill as it will be with what is typed. Waits for a pause in the typing unless [now].
  void _refreshBill({bool now = false}) {
    _billTimer?.cancel();
    _billTimer = Timer(now ? Duration.zero : const Duration(milliseconds: 450), _askBill);
  }

  Future<void> _askBill() async {
    if (!mounted || !_isClosing) return;
    final asked = ++_billAsked;
    final status = _status!;
    final entry = closingPreview(status, _f, _chargeTo, _ctx);
    final knew = _estimateOnBill == true;
    try {
      final res = await widget.d.session.api.request('POST', '/api/employee/service-requests/${pathSeg('${_service['id'] ?? _service['_id']}')}/bill-preview', body: {
        'serialNumber': _serial,
        'entry': {'status': entry.status, 'details': entry.details},
        'waiting': [for (final w in widget.waiting) w.toJson()],
      });
      if (!mounted || asked != _billAsked) return;
      final answer = res.data as Map;
      setState(() {
        _bill = answer['bill'] as Map;
        _estimateOnBill = answer['estimateOnBill'] == true;
        _estimateLeftOff = parseAmount(answer['estimateLeftOff']);
        _billError = null;
      });
      // Who pays is asked for (and named on the entry) because of the estimate: the bill is worked out again with it.
      if (_estimateOnBill != knew) await _askBill();
    } catch (e) {
      if (!mounted || asked != _billAsked) return;
      setState(() => _billError = friendlyError(e));
    }
  }

  Future<void> _editEntry(String updateId) async {
    final edit = await showEditStatusUpdateSheet(context, d: widget.d, serviceId: '${_service['id'] ?? _service['_id']}', updateId: updateId);
    if (!edit.sent || !mounted) return;
    try {
      final res = await widget.d.session.api.request('GET', '/api/employee/service-requests/${pathSeg('${_service['id'] ?? _service['_id']}')}');
      if (!mounted) return;
      final fresh = Map<String, dynamic>.from(res.data as Map);
      setState(() => _service = fresh);
      widget.onServiceChanged?.call(fresh, saved: edit.saved);
    } catch (e) {
      if (mounted) setState(() => _billError = friendlyError(e));
    }
    _refreshBill(now: true);
  }

  // --- Saving ---

  void _submit() {
    final status = _status;
    if (status == null) return;
    // Whether an estimate is still billed decides if the payer has to be named, so a close waits for the first bill.
    if (_isClosing && _estimateOnBill == null) {
      setState(() => _error = 'The bill of this unit is not loaded yet.');
      return;
    }
    final f = _f.copy();
    if (status == 'back_from_service' && !_whatsAppOn) f.informCustomer = false;
    if (status == 'closed' && !f.replaced) {
      // Typed with a replacement only.
      f.customerPayableCharge = '';
      f.chargeNotes = '';
    }
    var result = buildStatusDetails(status, f, _chargeTo, _ctx);
    if (result.ok) result = withCustomDetails(status, result.details!, f.custom);
    if (!result.ok) {
      setState(() => _error = result.error);
      return;
    }
    Navigator.of(context).pop(PendingChange(serialNumber: _serial, newStatus: status, details: result.details!));
  }

  @override
  Widget build(BuildContext context) {
    final note = challanNote(_unit);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const SectionLabel('New status'),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            for (final s in nextStatusesFor(_unit['status'], onChallan: _unit['onChallan'])) ChoicePill(rmaStatusName(s), selected: s == _status, onTap: () => setState(() => _choose(s))),
          ],
        ),
        if (note != null) ...[const SizedBox(height: 10), FormHint(note, warning: true)],
        const SizedBox(height: 16),
        if (_status != null) ...[
          // A form of its own per status: text boxes are not carried over from one to the other.
          KeyedSubtree(key: ValueKey(_status), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: _fields())),
          const SectionLabel('Other details'),
          CustomDetailFields(form: _f, onChanged: _changed),
          const SizedBox(height: 16),
          if (_error != null) ...[Text(_error!, style: const TextStyle(fontSize: 12.5, color: AppColors.dangerText)), const SizedBox(height: 10)],
          ScButton(label: isFinalStatus(_status) ? 'Continue to OTP' : 'Save status', expand: true, onTap: _submit),
        ],
      ],
    );
  }

  List<Widget> _fields() {
    final f = _f;
    switch (_status) {
      case 'gone_for_service':
        return [
          ServiceCenterFields(form: f, centers: _centers ?? const [], centersOn: _centersOn, onChanged: _changed),
          CarrierFields(
            form: f,
            outbound: true,
            onChanged: _changed,
            note: switch (_carriedOut) {
              CarriedForward.all => 'Carried forward from the last time this unit was sent. Change anything that is different now.',
              CarriedForward.carrierOnly => 'The carrier is the one used last time. Enter the docket and the charge of this trip.',
              CarriedForward.nothing => null,
            },
          ),
          if (carrierAmount(f) > 0) _whoPays('Who pays the courier / carrying charge'),
        ];
      case 'in_house_repair':
        return [
          FormTextField(label: 'Engineer name *', value: f.engineerName, hint: 'Who is repairing the unit?', onChanged: (v) => _write(() => f.engineerName = v)),
          const SizedBox(height: 14),
          RepairLinesFields(form: f, title: 'Parts used and repair charges', hint: 'Not known yet? Leave this empty. The parts can be added to this entry when the repair is done.', onChanged: _changed),
          _whoPays('Who pays for the repair'),
          DamageFoundFields(form: f, unit: _unit, onChanged: _changed),
          FormTextField(label: 'Note', value: f.notes, hint: 'Optional', maxLines: 2, onChanged: (v) => _write(() => f.notes = v)),
          const SizedBox(height: 16),
        ];
      case 'back_from_service':
        final amount = backFromServiceAmount(f);
        final canInform = canInformCustomer(_chargeTo, amount, whatsAppOn: _whatsAppOn);
        return [
          CarrierFields(
            form: f,
            outbound: false,
            onChanged: _changed,
            note: switch (_carriedBack) {
              CarriedForward.all => 'Carried forward from the last return of this unit. Change anything that is different now.',
              CarriedForward.carrierOnly => 'The carrier is the one used last time. Enter the docket and the charges of this return.',
              CarriedForward.nothing => null,
            },
          ),
          RepairLinesFields(form: f, title: 'Service center repair charges', hint: 'What the service center charged for. Leave it empty when there is no charge.', onChanged: _changed),
          FormTextField(label: 'Service center bill reference', value: f.billDetails, hint: 'Optional', onChanged: (v) => _write(() => f.billDetails = v)),
          const SizedBox(height: 11),
          FormTextField(label: 'Note', value: f.finalEstimate, hint: 'Optional', onChanged: (v) => _write(() => f.finalEstimate = v)),
          const SizedBox(height: 14),
          _whoPays('Who pays for the repair and the return courier'),
          FormHint(_chargeTo == 'company' ? "Borne by company: ${rupees(amount)}. Nothing is added to the customer's bill." : "Added to the customer's bill: ${rupees(amount)}", warning: true),
          const SizedBox(height: 6),
          FormTick('Tell the customer the charges on WhatsApp', value: canInform && f.informCustomer, onTap: canInform ? () => _write(() => f.informCustomer = !f.informCustomer) : null),
          if (!canInform) FormHint(informCustomerHint(_chargeTo, amount, whatsAppOn: _whatsAppOn)),
          const SizedBox(height: 14),
          DamageFoundFields(form: f, unit: _unit, onChanged: _changed),
        ];
      case 'closed':
        return [
          _billCard(),
          FormBox(title: 'Resolution', children: [
            Wrap(spacing: 8, runSpacing: 8, children: [
              ChoicePill('Repaired', selected: !f.replaced, onTap: () => _write(() => f.replaced = false)),
              ChoicePill('Replaced', selected: f.replaced, onTap: () => _write(() => f.replaced = true)),
            ]),
          ]),
          if (!f.replaced)
            RepairLinesFields(
              // Found again when the bill arrives and the parts around it change, so the keyboard stays open.
              key: const ValueKey('close-lines'),
              form: f,
              title: 'Extra charges at close (if any)',
              hint: _estimateOnBill == true ? 'Type the full repair charge here. It replaces the estimate from intake.' : 'Only what is not on the bill above. Amounts already on the bill are not typed again.',
              totalLabel: 'Added at close',
              onChanged: _changed,
            )
          else
            ..._replacementFields(),
          ..._whoPaysAtClose(),
          HandoverFields(form: f, title: 'Who is taking the product', onChanged: _changed),
          FormTextField(label: 'Handover note', value: f.handoverNotes, hint: 'Optional, e.g. accessories returned with the unit', maxLines: 2, onChanged: (v) => _write(() => f.handoverNotes = v)),
          const SizedBox(height: 14),
          ..._payment(),
        ];
      case 'same_day_replacement':
        return [
          _billCard(),
          ..._replacementFields(),
          ..._whoPaysAtClose(),
          HandoverFields(form: f, title: 'Who is taking the replacement', onChanged: _changed),
          ..._payment(),
        ];
      case 'rejected_for_service':
        return [
          FormTextField(label: 'Reason for rejection *', value: f.reason, hint: 'e.g. Liquid damage, not covered', maxLines: 3, onChanged: (v) => _write(() => f.reason = v)),
          const SizedBox(height: 14),
          HandoverFields(form: f, title: 'Who is taking the product back', required: false, onChanged: _changed),
        ];
      default:
        return const [];
    }
  }

  void _write(VoidCallback write) {
    write();
    _changed();
  }

  Widget _whoPays(String label) => WhoPaysFields(
        form: _f,
        chargeTo: _chargeTo,
        defaultPayer: _ctx.defaultPayer,
        hint: whoPaysHint(_payerUnit),
        reasonRequired: whoPaysReasonRequired(_chargeTo, _ctx),
        label: label,
        onChanged: _changed,
      );

  /// What this close adds to the bill. The payable charge is asked for with a replacement only.
  num get _addedAtClose => _status == 'same_day_replacement' || _f.replaced ? amountFromInput(_f.customerPayableCharge) ?? 0 : repairLinesTotal(_f.lines);

  List<Widget> _whoPaysAtClose() {
    final added = _addedAtClose;
    if (added <= 0 && _estimateOnBill != true) return const [];
    return [
      _whoPays(added > 0 ? 'Who pays for the charges added here' : 'Who pays'),
      if (added == 0) ...[
        FormHint(_chargeTo == 'company' ? "The estimate from intake is taken off the customer's bill." : 'The customer is billed the estimate from intake. Choose "Company bears it" to take it off the bill.'),
        const SizedBox(height: 14),
      ],
    ];
  }

  Widget _billCard() {
    if (_bill == null) {
      return FormBox(title: 'Bill for this unit', children: [
        if (_billError == null)
          const LinearProgressIndicator()
        else ...[
          FormHint(_billError!, warning: true),
          const SizedBox(height: 8),
          ScButton(label: 'Try again', kind: ScButtonKind.secondary, dense: true, onTap: () => _retryBill()),
        ],
      ]);
    }
    final added = _addedAtClose;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        UnitBillCard(bill: _bill!, onEditEntry: _editEntry),
        if (_billError != null) ...[
          FormHint('The bill above could not be refreshed. $_billError', warning: true),
          const SizedBox(height: 8),
          ScButton(label: 'Refresh the bill', kind: ScButtonKind.secondary, dense: true, onTap: () => _retryBill()),
          const SizedBox(height: 14),
        ],
        for (final text in [
          if (widget.waiting.isNotEmpty) 'The RMA total and the amount received include the other changes waiting to be saved.',
          if (_estimateOnBill == true && added > 0) 'The charge typed below replaces the estimate from intake.',
          if (_estimateOnBill == true && added == 0 && _chargeTo == 'customer') 'The estimate is billed only while no repair charge is entered. A charge typed below replaces it, so type the full amount.',
          if (_estimateLeftOff > 0 && added == 0)
            'The estimate at intake was ${rupees(_estimateLeftOff)}. It is not on the bill. If the customer pays for the repair, type the charge below.',
        ]) ...[FormHint(text, warning: true), const SizedBox(height: 10)],
      ],
    );
  }

  void _retryBill() {
    setState(() => _billError = null);
    _refreshBill(now: true);
  }

  List<Widget> _replacementFields() {
    final f = _f;
    final stock = _stock ?? const <Map>[];
    final loadingStock = _stockOn && _stock == null && !_stockFailed;
    return [
      FormBox(title: 'Replacement unit', note: 'In place of $_serial', children: [
        if (_stockOn) ...[
          Wrap(spacing: 8, runSpacing: 8, children: [
            ChoicePill('From stock', selected: f.fromStock, onTap: stock.isEmpty ? null : () => _write(() => f.fromStock = true)),
            ChoicePill('Type the serial number', selected: !f.fromStock, onTap: () => _write(() => f.fromStock = false)),
          ]),
          const SizedBox(height: 10),
        ],
        if (loadingStock) ...[const LinearProgressIndicator(), const SizedBox(height: 10)],
        if (_stockOn && _stock == null && _stockFailed) ...[
          const FormHint('The replacement stock could not be loaded.', warning: true),
          const SizedBox(height: 8),
          ScButton(label: 'Load the stock again', kind: ScButtonKind.secondary, dense: true, onTap: () => setState(() => unawaited(_loadStock()))),
          const SizedBox(height: 10),
        ],
        if (_stockOn && _stock != null && stock.isEmpty) ...[const FormHint('No replacement unit is available in stock.'), const SizedBox(height: 10)],
        if (f.fromStock)
          SearchPicker(
            options: [for (final s in stock) (id: '${s['value']}', label: '${s['label']}')],
            selectedId: f.stockId,
            hint: 'Search product or serial number',
            emptyText: 'No matching replacement unit.',
            onPick: (id) => _write(() => f.stockId = id),
          )
        else
          FormTextField(label: 'New serial number *', value: f.newSerial, scan: true, onChanged: (v) => _write(() => f.newSerial = v)),
        const SizedBox(height: 11),
        FormTextField(label: 'Charge incurred / payable (₹)', value: f.customerPayableCharge, amount: true, hint: '0', onChanged: (v) => _write(() => f.customerPayableCharge = v)),
        const SizedBox(height: 11),
        FormTextField(label: 'Note on the charge', value: f.chargeNotes, hint: 'Optional', onChanged: (v) => _write(() => f.chargeNotes = v)),
      ]),
    ];
  }

  List<Widget> _payment() {
    final f = _f;
    final balance = _bill?['balance'];
    return [
      ScButton(
        label: '${_showPayment ? 'Hide' : 'Record'} payment now${f.amountCollectedNow.trim().isNotEmpty && !_showPayment ? ' (filled)' : ''}',
        icon: PhosphorIconsRegular.receipt,
        kind: ScButtonKind.secondary,
        expand: true,
        onTap: () => setState(() => _showPayment = !_showPayment),
      ),
      const SizedBox(height: 14),
      if (_showPayment)
        FormBox(title: 'Payment (optional)', note: balance == null ? null : 'Balance to collect: ${rupees(parseAmount(balance))}', children: [
          FormTextField(label: 'Amount collected (₹)', value: f.amountCollectedNow, amount: true, onChanged: (v) => _write(() => f.amountCollectedNow = v)),
          const SizedBox(height: 11),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final m in const ['cash', 'upi', 'card', 'bank_transfer', 'cheque', 'other']) ChoicePill(m == 'upi' ? 'UPI' : labelize(m), selected: f.paymentMode == m, onTap: () => _write(() => f.paymentMode = m)),
          ]),
          const SizedBox(height: 11),
          FormTextField(label: 'Payment reference', value: f.paymentReference, hint: 'UPI ref / txn id', onChanged: (v) => _write(() => f.paymentReference = v)),
        ]),
    ];
  }
}
