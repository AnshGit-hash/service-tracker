import 'package:flutter/material.dart';

import '../core/api_client.dart' show pathSeg;
import '../core/helpers.dart';
import '../core/status_forms.dart';
import '../core/status_rules.dart';
import '../dashboard/firm/firm_data.dart';
import '../theme/app_theme.dart';
import '../widgets/common.dart';
import '../widgets/sheet_scaffold.dart';
import 'status_form_fields.dart';

/// Corrects one history entry: the form of its status, filled in from the entry as the server has it now. It can be
/// opened on top of the closing form, whose bill links to it.
///
/// `saved`: the server confirmed it. `sent`: a save was tried; after a timeout it may have arrived, so the caller
/// reads the request again.
Future<({bool sent, bool saved})> showEditStatusUpdateSheet(BuildContext context, {required FirmData d, required String serviceId, required String updateId}) async {
  var sent = false;
  final saved = await showScSheet<bool>(
    context,
    title: 'Edit entry',
    enableDrag: false,
    child: _EditEntry(d: d, serviceId: serviceId, updateId: updateId, onSend: () => sent = true),
  );
  return (sent: sent, saved: saved == true);
}

class _EditEntry extends StatefulWidget {
  const _EditEntry({required this.d, required this.serviceId, required this.updateId, required this.onSend});
  final FirmData d;
  final String serviceId;
  final String updateId;
  final VoidCallback onSend;

  @override
  State<_EditEntry> createState() => _EditEntryState();
}

class _EditEntryState extends State<_EditEntry> {
  OpenedEntry? _opened;
  late StatusForm _form;
  List<Map> _centers = const [];
  String? _loadError;
  String? _error;
  bool _saving = false;

  String get _path => '/api/employee/service-requests/${pathSeg(widget.serviceId)}';
  bool get _centersOn => widget.d.session.moduleOn('service-centers');
  bool get _whatsAppOn => widget.d.session.moduleOn('whatsapp-notifications');

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final api = widget.d.session.api;
    try {
      // The row on the screen behind can be out of date, and saving replaces the whole entry.
      final service = Map<String, dynamic>.from((await api.request('GET', _path)).data as Map);
      final entry = (service['statusUpdates'] as List? ?? const []).whereType<Map>().where((u) => '${u['id'] ?? ''}' == widget.updateId).firstOrNull;
      if (entry == null) throw 'This entry is no longer on the service request.';
      if (!isLiveUpdate(entry)) throw 'This entry was undone and can no longer be edited.';

      var centers = const <Map>[];
      if (_centersOn && (entry['status'] == 'gone_for_service' || openEntry(service, entry, const []).hasCenter)) {
        try {
          centers = normalizeItems((await api.request('GET', '/api/firm-admin/service-contacts')).data);
        } catch (_) {
          // Without the list the stored center is shown as typed, and kept unless it is changed.
        }
      }
      var estimateOnBill = false;
      final serial = entrySerial(entry);
      if (isClosingEntry(entry) && findUnit(service, serial) != null) {
        final res = await api.request('POST', '$_path/bill-preview', body: {'serialNumber': serial, 'withoutEntryId': widget.updateId});
        estimateOnBill = (res.data as Map)['estimateOnBill'] == true;
      }
      if (!mounted) return;
      final opened = openEntry(service, entry, centers, estimateOnBill: estimateOnBill);
      setState(() {
        _centers = centers;
        _form = opened.opening.copy();
        _opened = opened;
      });
    } catch (e) {
      if (mounted) setState(() => _loadError = friendlyError(e));
    }
  }

  Future<void> _save() async {
    final result = buildEntryDetails(_opened!, _form, _centers);
    if (!result.ok) {
      setState(() => _error = result.error);
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    widget.onSend();
    try {
      await widget.d.session.api.request('PUT', '$_path/status/${pathSeg(widget.updateId)}', body: {'details': result.details});
      widget.d.session.showToast('The entry is saved. The bill and the delivery challan follow it.');
      if (mounted) Navigator.of(context).pop(true);
    } catch (e) {
      if (mounted) {
        setState(() {
          _saving = false;
          _error = friendlyError(e);
        });
      }
    }
  }

  void _changed() => setState(() => _error = null);

  void _write(VoidCallback write) {
    write();
    _changed();
  }

  @override
  Widget build(BuildContext context) {
    final opened = _opened;
    if (opened == null) {
      return _loadError == null
          ? const Padding(padding: EdgeInsets.symmetric(vertical: 40), child: Center(child: CircularProgressIndicator()))
          : Padding(padding: const EdgeInsets.symmetric(vertical: 16), child: Text(_loadError!, style: const TextStyle(fontSize: 13, color: AppColors.dangerText)));
    }
    // Not closed while it is saving: the answer, and a refusal above all, has to be seen.
    return PopScope(
      canPop: !_saving,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('${rmaStatusName(opened.status)}${opened.serial.isEmpty ? '' : ' · ${opened.serial}'}', style: TextStyle(fontSize: 12.5, color: AppColors.textMuted(0.65))),
          const SizedBox(height: 14),
          ..._fields(opened),
          const SectionLabel('Other details'),
          CustomDetailFields(form: _form, onChanged: _changed),
          const SizedBox(height: 16),
          if (_error != null) ...[Text(_error!, style: const TextStyle(fontSize: 12.5, color: AppColors.dangerText)), const SizedBox(height: 10)],
          ScButton(label: _saving ? 'Saving…' : 'Save changes', expand: true, onTap: _saving ? null : _save),
        ],
      ),
    );
  }

  List<Widget> _fields(OpenedEntry opened) {
    final f = _form;
    final payer = payerOfEntry(opened, f, centers: _centers);
    final amount = entryAmount(opened, f);
    const gap = SizedBox(height: 14);

    Widget text(String label, String value, void Function(String) write, {String hint = 'Optional', int maxLines = 1, bool number = false}) =>
        Padding(padding: const EdgeInsets.only(bottom: 12), child: FormTextField(label: label, value: value, hint: hint, maxLines: maxLines, amount: number, onChanged: (v) => _write(() => write(v))));

    List<Widget> whoPays(String label) => [
          if (payer.asked)
            WhoPaysFields(form: f, chargeTo: payer.chargeTo, defaultPayer: payer.ctx.defaultPayer, hint: payer.hint, reasonRequired: payer.reasonRequired, label: label, onChanged: _changed),
        ];

    List<Widget> whoPaysAtClose() => [
          ...whoPays(amount > 0 ? 'Who pays for the charges on this entry' : 'Who pays'),
          if (opened.estimateOnBill) ...[
            FormHint(amount > 0
                ? 'The charges on this entry stand in place of the estimate from intake.'
                : payer.chargeTo == 'company'
                    ? "The estimate from intake is not on the customer's bill."
                    : 'With no charge here the customer is billed the estimate from intake.'),
            gap,
          ],
        ];

    List<Widget> payable(String label) => [
          if (opened.shows.payableCharge) ...[
            text(label, f.customerPayableCharge, (v) => f.customerPayableCharge = v, hint: '0', number: true),
            text('Note on the charge', f.chargeNotes, (v) => f.chargeNotes = v),
          ],
          if (opened.shows.otherCharges) text('Other charges (₹)', f.otherCharges, (v) => f.otherCharges = v, hint: '0', number: true),
        ];

    final handoverRequired = namesHandover(opened.stored);
    List<Widget> handoverNote() => [if (opened.shows.handoverNotes) text('Handover note', f.handoverNotes, (v) => f.handoverNotes = v, maxLines: 2)];

    switch (opened.kind) {
      case 'gone_for_service':
        return [
          ServiceCenterFields(form: f, centers: _centers, centersOn: _centersOn, title: 'Sent to service center', savesNew: false, onChanged: _changed),
          CarrierFields(form: f, outbound: true, onChanged: _changed),
          ...whoPays('Who pays the courier / carrying charge'),
        ];
      case 'in_house_repair':
        return [
          text('Engineer name *', f.engineerName, (v) => f.engineerName = v, hint: 'Who repaired the unit?'),
          RepairLinesFields(form: f, title: 'Parts used and repair charges', onChanged: _changed),
          ...whoPays('Who pays for the repair'),
          DamageFoundFields(form: f, unit: opened.unit, onChanged: _changed),
          text('Note', f.notes, (v) => f.notes = v, maxLines: 2),
          if (opened.hasCenter) ...[
            ServiceCenterFields(form: f, centers: _centers, centersOn: _centersOn, title: 'Service center on this entry', savesNew: false, onChanged: _changed),
            const FormHint('An in-house repair needs no service center. To take it off, choose "Type it here" and clear the name.'),
            gap,
          ],
        ];
      case 'back_from_service':
        final canInform = canInformCustomer(payer.chargeTo, amount, whatsAppOn: _whatsAppOn);
        return [
          CarrierFields(form: f, outbound: false, onChanged: _changed),
          RepairLinesFields(form: f, title: 'Service center repair charges', onChanged: _changed),
          text('Service center bill reference', f.billDetails, (v) => f.billDetails = v),
          text('Note', f.finalEstimate, (v) => f.finalEstimate = v),
          ...whoPays('Who pays for the repair and the return courier'),
          FormHint(payer.chargeTo == 'company' ? "Borne by company: ${rupees(amount)}. Nothing is added to the customer's bill." : "On the customer's bill: ${rupees(amount)}", warning: true),
          const SizedBox(height: 6),
          FormTick('Tell the customer the charges on WhatsApp', value: canInform && f.informCustomer, onTap: canInform ? () => _write(() => f.informCustomer = !f.informCustomer) : null),
          FormHint(canInform ? 'Saving here sends nothing. The charges are in the message when you resend the notification.' : informCustomerHint(payer.chargeTo, amount, whatsAppOn: _whatsAppOn)),
          gap,
          DamageFoundFields(form: f, unit: opened.unit, onChanged: _changed),
        ];
      case 'closed':
        return [
          RepairLinesFields(form: f, title: 'Charges added at close', hint: 'Charges of a repair, a return or a courier are corrected in their own entry.', totalLabel: 'Added at close', onChanged: _changed),
          ...payable('Additional payable charge (₹)'),
          ...whoPaysAtClose(),
          HandoverFields(form: f, title: 'Who took the product', required: handoverRequired, onChanged: _changed),
          ...handoverNote(),
        ];
      case 'same_day_replacement':
        return [
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: FormTextField(
              label: 'New serial number${opened.opening.newSerial.isEmpty ? '' : ' *'}',
              value: f.newSerial,
              scan: true,
              hint: 'In place of ${opened.serial.isEmpty ? 'the old unit' : opened.serial}',
              onChanged: (v) => _write(() => f.newSerial = v),
            ),
          ),
          if (opened.shows.lines) RepairLinesFields(form: f, title: 'Charges added at close', totalLabel: 'Added at close', onChanged: _changed),
          ...payable('Charge incurred / payable (₹)'),
          ...whoPaysAtClose(),
          HandoverFields(form: f, title: 'Who took the replacement', required: handoverRequired, onChanged: _changed),
          ...handoverNote(),
        ];
      case 'rejected_for_service':
        return [
          text('Reason for rejection *', f.reason, (v) => f.reason = v, hint: '', maxLines: 3),
          HandoverFields(form: f, title: 'Who took the product back', required: false, onChanged: _changed),
        ];
      default:
        return const [FormHint('This entry has no details of its own. You can add details below.'), gap];
    }
  }
}
