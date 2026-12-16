import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../../core/helpers.dart';
import '../../core/onsite_warranty.dart';
import '../../core/serial_anchor.dart';
import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import 'photo_field.dart';
import 'serial_anchor_note.dart';

/// The engineer's warranty check: the sale date and warranty period from the
/// invoice (with a photo of it), and whether the failure came from water
/// damage, physical damage or high voltage. The result is worked out as they
/// fill it in, and again on the server. Pops `true` once saved.
class OnsiteWarrantyScreen extends StatefulWidget {
  const OnsiteWarrantyScreen({super.key, required this.job});
  final Map<String, dynamic> job;

  @override
  State<OnsiteWarrantyScreen> createState() => _OnsiteWarrantyScreenState();
}

class _OnsiteWarrantyScreenState extends State<OnsiteWarrantyScreen> {
  DateTime? _saleDate;
  final _months = TextEditingController();
  final _notes = TextEditingController();
  bool _noInvoice = false;
  final _exclusions = <String>{};
  List<UploadedPhoto> _invoice = [];
  List<UploadedPhoto> _evidence = [];
  bool _uploading = false;
  bool _saving = false;

  /// The serial's purchase-date anchor. When the firm enforces it and the date is fixed, the sale date is
  /// read-only and no invoice is needed; for an undated serial the date is mandatory ("no invoice" is not offered).
  SerialAnchor? _anchor;

  bool get _dateFixed => _anchor?.readOnly ?? false;
  bool get _noInvoiceAllowed => !(_anchor?.dateMandatory ?? false);

  Future<void> _loadAnchor() async {
    final product = widget.job['productDetails'];
    final serial = product is Map ? '${product['serialNumber'] ?? ''}'.trim() : '';
    if (serial.isEmpty) return;
    final anchor = await fetchSerialAnchor(context.read<AppSession>().api, serial: serial, jobKind: 'on_site', jobId: recordId(widget.job), enabled: context.read<AppSession>().moduleOn('serial-anchors'));
    if (!mounted || anchor == null) return;
    setState(() {
      _anchor = anchor;
      if (anchor.readOnly) {
        _saleDate = anchor.purchaseDate;
        _noInvoice = false;
      } else if (anchor.dateMandatory) {
        _noInvoice = false;
      }
    });
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _loadAnchor());
    final j = widget.job;
    final w = j['warranty'];
    if (w is Map) {
      _saleDate = DateTime.tryParse('${w['saleDate'] ?? ''}');
      _months.text = w['warrantyMonths'] == null ? '' : '${w['warrantyMonths']}';
      _noInvoice = w['noInvoice'] == true;
      _exclusions.addAll(((w['exclusions'] as List?) ?? const []).map((e) => '$e'));
      if ('${w['invoiceUrl'] ?? ''}'.isNotEmpty) _invoice = [UploadedPhoto('${w['invoiceUrl']}')];
      _evidence = [for (final u in (w['evidencePhotos'] as List? ?? const [])) UploadedPhoto('$u')];
      _notes.text = '${w['notes'] ?? ''}';
    } else {
      // Start from what the ticket already knows.
      final billing = j['billingDetails'];
      _saleDate = billing is Map ? DateTime.tryParse('${billing['billingDate'] ?? ''}') : null;
      // The office's months when they logged the ticket, else the catalogue's for this product.
      final logged = billing is Map ? billing['warrantyMonths'] : null;
      final suggested = j['suggestedWarrantyMonths'];
      if (logged is num) {
        _months.text = '${logged.toInt()}';
      } else if (suggested is num) {
        _months.text = '${suggested.toInt()}';
      }
      // The invoice photo the office attached (the engineer can replace it).
      final invoice = billing is Map ? '${billing['invoiceUrl'] ?? ''}' : '';
      if (invoice.isNotEmpty) _invoice = [UploadedPhoto(invoice)];
    }
  }

  @override
  void dispose() {
    _months.dispose();
    _notes.dispose();
    super.dispose();
  }

  WarrantyResult? get _result {
    try {
      return assessWarranty(saleDate: _saleDate, warrantyMonths: int.tryParse(_months.text.trim()), exclusions: _exclusions, noInvoice: _noInvoice);
    } on FormatException {
      return null;
    }
  }

  String? get _problem {
    try {
      assessWarranty(saleDate: _saleDate, warrantyMonths: int.tryParse(_months.text.trim()), exclusions: _exclusions, noInvoice: _noInvoice);
      return null;
    } on FormatException catch (e) {
      return e.message;
    }
  }

  bool get _busy => _uploading || _saving;
  bool get _ready => _result != null && (_noInvoice || _invoice.isNotEmpty || _dateFixed) && (_exclusions.isEmpty || _evidence.isNotEmpty);

  Future<void> _pickDate() async {
    if (_dateFixed) {
      return;
    }
    final ist = istToday();
    final now = DateTime(ist.year, ist.month, ist.day);
    final picked = await showDatePicker(context: context, initialDate: _saleDate ?? now, firstDate: DateTime(now.year - 15), lastDate: now);
    if (picked != null) setState(() => _saleDate = DateTime.utc(picked.year, picked.month, picked.day));
  }

  Future<void> _save() async {
    if (!_ready || _busy) return;
    final session = context.read<AppSession>();
    setState(() => _saving = true);
    try {
      await session.api.request(
        'POST',
        '/api/on-site/requests/${recordId(widget.job)}/warranty',
        body: {
          'saleDate': _saleDate == null ? '' : DateFormat('yyyy-MM-dd').format(_saleDate!),
          'warrantyMonths': _months.text.trim(),
          'exclusions': _exclusions.toList(),
          'noInvoice': _noInvoice && _noInvoiceAllowed,
          'invoiceUrl': _noInvoice || _invoice.isEmpty ? null : _invoice.first.url,
          'evidencePhotos': _exclusions.isEmpty ? <String>[] : [for (final p in _evidence) p.url],
          'notes': _notes.text.trim(),
        },
      );
      session.showToast('Warranty saved.');
      if (mounted) Navigator.of(context).pop(true);
    } catch (e) {
      session.showToast(friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final customer = (widget.job['customerDetails'] as Map?) ?? {};
    final result = _result;
    final fmt = DateFormat('d MMM yyyy');
    return Scaffold(
      appBar: AppHeader(title: 'Warranty check', subtitle: '${widget.job['ticketId'] ?? ''} · ${customer['name'] ?? ''}'),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
        children: [
          const InfoBanner(
            icon: PhosphorIconsRegular.shieldCheck,
            text: 'Use the invoice for the sale date. A product is out of warranty if the period is over, or if the failure came from water damage, physical damage or high voltage.',
          ),
          const SizedBox(height: 16),
          const SectionLabel('Invoice'),
          Container(
            padding: const EdgeInsets.all(13),
            decoration: BoxDecoration(
              color: AppColors.surface,
              borderRadius: BorderRadius.circular(AppRadius.md),
              border: Border.all(color: AppColors.neutral800),
            ),
            // The checkbox row paints on the nearest Material; without this the card's colour would hide it.
            child: Material(
              type: MaterialType.transparency,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(_dateFixed ? 'Date of sale (locked)' : 'Date of sale', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.65))),
                  const SizedBox(height: 6),
                  GestureDetector(
                    onTap: _busy ? null : _pickDate,
                    child: Container(
                      width: double.infinity,
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 13),
                      decoration: BoxDecoration(
                        color: AppColors.bg,
                        borderRadius: BorderRadius.circular(AppRadius.md),
                        border: Border.all(color: AppColors.divider),
                      ),
                      child: Row(
                        children: [
                          Expanded(
                            child: Text(
                              _saleDate == null ? 'Select the date' : fmt.format(_saleDate!),
                              style: TextStyle(fontSize: 14.5, color: _saleDate == null ? AppColors.textMuted(0.4) : AppColors.text),
                            ),
                          ),
                          Icon(PhosphorIconsRegular.calendarBlank, size: 18, color: AppColors.textMuted(0.6)),
                        ],
                      ),
                    ),
                  ),
                  SerialAnchorNote(
                    anchor: _anchor,
                    onCorrected: (fresh) => setState(() {
                      _anchor = fresh;
                      if (fresh.readOnly) _saleDate = fresh.purchaseDate;
                    }),
                  ),
                  const SizedBox(height: 12),
                  ScField(label: 'Warranty period (months)', controller: _months, keyboardType: TextInputType.number, hint: 'e.g. 12', onChanged: (_) => setState(() {})),
                  const SizedBox(height: 4),
                  if (_noInvoiceAllowed)
                    CheckboxListTile(
                    value: _noInvoice,
                    onChanged: _busy ? null : (v) => setState(() => _noInvoice = v ?? false),
                    contentPadding: EdgeInsets.zero,
                    controlAffinity: ListTileControlAffinity.leading,
                    dense: true,
                    title: const Text('The customer has no invoice', style: TextStyle(fontSize: 13.5)),
                    subtitle: Text('Counts as out of warranty unless the office decides otherwise.', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5))),
                  ),
                ],
              ),
            ),
          ),
          if (!_noInvoice) ...[
            const SizedBox(height: 12),
            PhotoField(
              label: 'Invoice photo',
              hint: _dateFixed ? 'Optional: the sale date is already fixed for this serial number.' : 'The whole invoice, with the date readable.',
              required: !_dateFixed,
              photos: _invoice,
              onChanged: (l) => setState(() => _invoice = l),
              onBusy: (b) => setState(() => _uploading = b),
            ),
          ],
          const SizedBox(height: 18),
          const SectionLabel('What caused the failure?'),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 4),
            decoration: BoxDecoration(
              color: AppColors.surface,
              borderRadius: BorderRadius.circular(AppRadius.md),
              border: Border.all(color: AppColors.neutral800),
            ),
            child: Material(
              type: MaterialType.transparency,
              child: Column(
                children: [
                  for (final e in kWarrantyExclusions.entries)
                    CheckboxListTile(
                      value: _exclusions.contains(e.key),
                      onChanged: _busy ? null : (v) => setState(() => v == true ? _exclusions.add(e.key) : _exclusions.remove(e.key)),
                      contentPadding: EdgeInsets.zero,
                      controlAffinity: ListTileControlAffinity.leading,
                      dense: true,
                      title: Text(e.value, style: const TextStyle(fontSize: 13.5)),
                    ),
                ],
              ),
            ),
          ),
          if (_exclusions.isNotEmpty) ...[
            const SizedBox(height: 12),
            PhotoField(
              label: 'Photos of the damage',
              hint: 'Show the water marks, the crack, the burnt part…',
              required: true,
              max: 5,
              photos: _evidence,
              onChanged: (l) => setState(() => _evidence = l),
              onBusy: (b) => setState(() => _uploading = b),
            ),
          ],
          const SizedBox(height: 14),
          ScField(label: 'Notes (optional)', controller: _notes, maxLines: 2),
          const SizedBox(height: 16),
          if (result == null)
            InfoBanner(icon: PhosphorIconsRegular.info, text: _problem ?? 'Fill in the details above.', color: AppColors.neutral400)
          else
            InfoBanner(
              icon: result.inWarranty ? PhosphorIconsRegular.checkCircle : PhosphorIconsRegular.warningCircle,
              text: result.inWarranty
                  ? 'In warranty${result.expiresOn == null ? '' : ' until ${fmt.format(result.expiresOn!)}'}. The part cost is covered.'
                  : 'Out of warranty: ${result.reasons.map((r) => kWarrantyReasonLabels[r] ?? r).join(', ')}. The customer pays for parts and service.',
              color: result.inWarranty ? AppColors.accent : AppColors.neutral300,
            ),
          const SizedBox(height: 16),
          ScButton(label: _saving ? 'Saving…' : 'Save warranty check', icon: PhosphorIconsRegular.shieldCheck, expand: true, onTap: _ready && !_busy ? _save : null),
        ],
      ),
    );
  }
}
