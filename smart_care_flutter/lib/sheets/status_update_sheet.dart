import 'package:flutter/material.dart';

import '../core/api_client.dart';
import '../core/helpers.dart';
import '../theme/app_theme.dart';
import '../widgets/common.dart';
import '../widgets/sheet_scaffold.dart';

const kServiceStatuses = [
  'in_for_service',
  'gone_for_service',
  'in_house_repair',
  'back_from_service',
  'same_day_replacement',
  'rejected_for_service',
  'closed',
];

class StatusUpdateResult {
  StatusUpdateResult(this.status, this.otp, this.details);
  final String status;
  final String otp;
  final Map<String, dynamic> details;
}

/// Batch/single item status-update sheet for a service request. Field set
/// changes with the chosen status, and every alias key the backend expects
/// is sent (see `PUT .../items/{serial}/status` in API_REFERENCE.md and
/// the field-shape notes in CURRENT_ARCHITECTURE.md §3) — e.g. `repairCost`
/// is mirrored as `totalAmount`/`customerPayableCharge` for compatibility.
///
/// The website's `StatusUpdateDetailsModal` is opened per-item, so a
/// replacement there always has an unambiguous old→new serial pair. This
/// sheet is shared across a possibly-multi-item selection, so the
/// stock/manual replacement picker (which needs one definite "old serial")
/// only appears when exactly one item — [serialNumbers].length == 1 — is
/// selected; see `serviceRequest.service.ts` `updateServiceRequestItemStatus`,
/// which reads `details.replacementStockId` (auto-builds `replacements`) or
/// `details.replacements` directly, never a flat `newSerialNumber`.
Future<StatusUpdateResult?> showStatusUpdateSheet(
  BuildContext context, {
  required List<String> serialNumbers,
  required ApiClient api,
  String initialStatus = 'in_house_repair',
  String? subtitle,
  // With Stock off for the firm there is no replacement-stock picker, only manual entry.
  bool stockEnabled = true,
  // With Service Centers off there is no registered-centre list to pick from.
  bool serviceCentersEnabled = true,
}) {
  return showScSheet<StatusUpdateResult>(
    context,
    title: 'Update status',
    subtitle: subtitle ?? '${serialNumbers.length} item${serialNumbers.length == 1 ? '' : 's'} selected',
    child: _StatusUpdateForm(serialNumbers: serialNumbers, api: api, initialStatus: initialStatus, stockEnabled: stockEnabled, serviceCentersEnabled: serviceCentersEnabled),
  );
}

class _StatusUpdateForm extends StatefulWidget {
  const _StatusUpdateForm({required this.serialNumbers, required this.api, required this.initialStatus, this.stockEnabled = true, this.serviceCentersEnabled = true});
  final List<String> serialNumbers;
  final ApiClient api;
  final String initialStatus;
  final bool stockEnabled;
  final bool serviceCentersEnabled;

  @override
  State<_StatusUpdateForm> createState() => _StatusUpdateFormState();
}

class _StatusUpdateFormState extends State<_StatusUpdateForm> {
  late String status = kServiceStatuses.contains(widget.initialStatus) ? widget.initialStatus : 'in_house_repair';
  final otp = TextEditingController();
  final notes = TextEditingController();
  final serviceCenter = TextEditingController();
  // Same registered/manual choice as the website's status-update dialog and this
  // app's own edit-status-details sheet — was missing here, so every gone_for_service
  // / in_house_repair update had to be typed by hand even when the centre was already
  // on file.
  String serviceCenterMode = 'manual';
  bool _loadingServiceCenters = false;
  List<Map<String, dynamic>> _serviceCenters = [];
  String? _selectedServiceCenterId;
  final manualScPhone = TextEditingController();
  final manualScAddress = TextEditingController();
  final tracking = TextEditingController();
  final courierName = TextEditingController();
  final courierCharge = TextEditingController();
  final serviceChargeReturn = TextEditingController();
  final repairCost = TextEditingController();
  final newSerial = TextEditingController();
  final paymentAmount = TextEditingController();
  final paymentReference = TextEditingController();
  String paymentMode = 'cash';
  String resolution = 'repaired';
  String replacementSource = 'manual';
  bool _loadingStock = false;
  List<Map<String, dynamic>> _stock = [];
  String? _selectedStockId;

  bool get isTerminal => status == 'closed' || status == 'same_day_replacement' || status == 'rejected_for_service';
  bool get isSingle => widget.serialNumbers.length == 1;
  bool get isReplacement => status == 'same_day_replacement' || (status == 'closed' && resolution == 'replaced');

  Future<void> _loadStock() async {
    if (!widget.stockEnabled || _stock.isNotEmpty || _loadingStock || !isSingle) return;
    setState(() => _loadingStock = true);
    try {
      final res = await widget.api.request('GET', '/api/firm-admin/replacement-stock?status=available');
      if (mounted) setState(() => _stock = normalizeItems(res.data));
    } catch (_) {
      // Degrade to manual entry — matches the original's silent fallback.
    } finally {
      if (mounted) setState(() => _loadingStock = false);
    }
  }

  Future<void> _loadServiceCenters() async {
    if (!widget.serviceCentersEnabled || _serviceCenters.isNotEmpty || _loadingServiceCenters) return;
    setState(() => _loadingServiceCenters = true);
    try {
      final res = await widget.api.request('GET', '/api/firm-admin/service-contacts');
      if (mounted) setState(() => _serviceCenters = normalizeItems(res.data));
    } catch (_) {
      // Degrade to manual entry, same as the replacement-stock lookup above.
    } finally {
      if (mounted) setState(() => _loadingServiceCenters = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (isSingle && isReplacement && _stock.isEmpty && !_loadingStock) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _loadStock());
    }
    if ((status == 'gone_for_service' || status == 'in_house_repair') && _serviceCenters.isEmpty && !_loadingServiceCenters) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _loadServiceCenters());
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SectionLabel('New status'),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: kServiceStatuses.map((s) {
            final sel = s == status;
            return Material(
              color: Colors.transparent,
              child: InkWell(
                onTap: () => setState(() => status = s),
                borderRadius: BorderRadius.circular(20),
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                  decoration: BoxDecoration(border: Border.all(color: sel ? AppColors.accent : AppColors.divider), borderRadius: BorderRadius.circular(20)),
                  child: Text(labelize(s), style: TextStyle(fontSize: 12, color: sel ? AppColors.accent : AppColors.text)),
                ),
              ),
            );
          }).toList(),
        ),
        const SizedBox(height: 16),
        if (isTerminal) ...[
          ScField(label: 'OTP', controller: otp, hint: 'Sent to the customer'),
          const SizedBox(height: 12),
        ],
        if (status == 'gone_for_service' || status == 'in_house_repair') ...[
          Row(children: [
            if (widget.serviceCentersEnabled) ...[
              _chip('Choose registered', serviceCenterMode == 'registered', _serviceCenters.isEmpty ? null : () => setState(() => serviceCenterMode = 'registered')),
              const SizedBox(width: 8),
            ],
            _chip('Manual entry', serviceCenterMode == 'manual', () => setState(() => serviceCenterMode = 'manual')),
          ]),
          const SizedBox(height: 10),
          if (serviceCenterMode == 'registered')
            _loadingServiceCenters
                ? const Padding(padding: EdgeInsets.symmetric(vertical: 8), child: LinearProgressIndicator())
                : _serviceCenters.isEmpty
                    ? Text('No registered service centres.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.6)))
                    : Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: _serviceCenters.map((sc) {
                          final id = recordId(sc);
                          final sel = id == _selectedServiceCenterId;
                          return Material(
                            color: Colors.transparent,
                            child: InkWell(
                              onTap: () => setState(() => _selectedServiceCenterId = id),
                              borderRadius: BorderRadius.circular(20),
                              child: Container(
                                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                                decoration: BoxDecoration(border: Border.all(color: sel ? AppColors.accent : AppColors.divider), borderRadius: BorderRadius.circular(20)),
                                child: Text('${sc['name']}${sc['phone'] != null ? ' (${sc['phone']})' : ''}', style: TextStyle(fontSize: 12, color: sel ? AppColors.accent : AppColors.text)),
                              ),
                            ),
                          );
                        }).toList(),
                      )
          else ...[
            ScField(label: 'Service centre / vendor', controller: serviceCenter),
            const SizedBox(height: 10),
            ScField(label: 'Phone (optional)', controller: manualScPhone),
            const SizedBox(height: 10),
            ScField(label: 'Address (optional)', controller: manualScAddress),
          ],
          const SizedBox(height: 12),
          ScField(label: 'Docket / tracking no.', controller: tracking),
          const SizedBox(height: 12),
          ScField(label: 'Courier name', controller: courierName),
          if (status == 'gone_for_service') ...[
            const SizedBox(height: 12),
            ScField(label: 'Outbound courier charge (₹)', controller: courierCharge),
          ],
          const SizedBox(height: 12),
        ],
        if (status == 'back_from_service') ...[
          ScField(label: 'Return docket no.', controller: tracking),
          const SizedBox(height: 12),
          ScField(label: 'Courier name', controller: courierName),
          const SizedBox(height: 12),
          ScField(label: 'Return courier charge (₹)', controller: courierCharge),
          const SizedBox(height: 12),
          ScField(label: 'Service charge from centre (₹)', controller: serviceChargeReturn),
          const SizedBox(height: 12),
        ],
        if (status == 'closed') ...[
          const SectionLabel('Resolution', padding: EdgeInsets.only(bottom: 6)),
          Row(children: [
            _chip('Repaired', resolution == 'repaired', () => setState(() => resolution = 'repaired')),
            const SizedBox(width: 8),
            _chip('Replaced', resolution == 'replaced', () => setState(() => resolution = 'replaced')),
          ]),
          const SizedBox(height: 12),
        ],
        if (status == 'closed' && resolution == 'repaired') ...[
          ScField(label: 'Parts & service total (₹)', controller: repairCost),
          const SizedBox(height: 12),
        ],
        if (isReplacement) ...[
          if (!isSingle)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(color: AppColors.warning.withValues(alpha: 0.12), borderRadius: BorderRadius.circular(AppRadius.sm)),
                child: const Text('Replacement stock/serial can only be recorded when updating one item at a time — update items individually to track their replacement units.', style: TextStyle(fontSize: 11.5)),
              ),
            )
          else ...[
            const SectionLabel('Replacement unit', padding: EdgeInsets.only(bottom: 6)),
            if (widget.stockEnabled)
              Row(children: [
                _chip('From stock', replacementSource == 'stock', () => setState(() => replacementSource = 'stock')),
                const SizedBox(width: 8),
                _chip('Manual entry', replacementSource == 'manual', () => setState(() => replacementSource = 'manual')),
              ]),
            const SizedBox(height: 10),
            if (widget.stockEnabled && replacementSource == 'stock')
              _loadingStock
                  ? const Padding(padding: EdgeInsets.symmetric(vertical: 8), child: LinearProgressIndicator())
                  : _stock.isEmpty
                      ? Text('No available replacement stock.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.6)))
                      : Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: _stock.map((s) {
                            final id = recordId(s);
                            final sel = id == _selectedStockId;
                            return Material(
                              color: Colors.transparent,
                              child: InkWell(
                                onTap: () => setState(() => _selectedStockId = id),
                                borderRadius: BorderRadius.circular(20),
                                child: Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                                  decoration: BoxDecoration(border: Border.all(color: sel ? AppColors.accent : AppColors.divider), borderRadius: BorderRadius.circular(20)),
                                  child: Text('${s['productName'] ?? ''} · ${s['serialNumber'] ?? ''}', style: TextStyle(fontSize: 12, color: sel ? AppColors.accent : AppColors.text)),
                                ),
                              ),
                            );
                          }).toList(),
                        )
            else
              ScField(label: 'New serial number', controller: newSerial, scan: true),
            const SizedBox(height: 12),
          ],
          ScField(label: 'Charge incurred / payable (₹)', controller: repairCost),
          const SizedBox(height: 12),
        ],
        if (status == 'closed' || status == 'same_day_replacement') ...[
          ScField(label: 'Amount collected now (optional, ₹)', controller: paymentAmount),
          const SizedBox(height: 12),
          const SectionLabel('Payment mode', padding: EdgeInsets.only(bottom: 6)),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: ['cash', 'upi', 'card', 'bank_transfer', 'cheque', 'other'].map((m) {
              final sel = m == paymentMode;
              return Material(
                color: Colors.transparent,
                child: InkWell(
                  onTap: () => setState(() => paymentMode = m),
                  borderRadius: BorderRadius.circular(20),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                    decoration: BoxDecoration(border: Border.all(color: sel ? AppColors.accent : AppColors.divider), borderRadius: BorderRadius.circular(20)),
                    child: Text(labelize(m), style: TextStyle(fontSize: 12, color: sel ? AppColors.accent : AppColors.text)),
                  ),
                ),
              );
            }).toList(),
          ),
          const SizedBox(height: 12),
          ScField(label: 'Payment reference', controller: paymentReference),
          const SizedBox(height: 12),
        ],
        if (status == 'rejected_for_service') ...[
          ScField(label: 'Reason', controller: notes, maxLines: 3, hint: 'e.g. Liquid damage, physical damage not covered.'),
        ] else if (status == 'closed') ...[
          ScField(label: 'Handover notes', controller: notes, maxLines: 3, hint: 'e.g. Handed over to customer.'),
        ] else ...[
          ScField(label: 'Remarks', controller: notes, maxLines: 3),
        ],
        const SizedBox(height: 16),
        ScButton(label: 'Apply', expand: true, onTap: _submit),
      ],
    );
  }

  Widget _chip(String label, bool sel, VoidCallback? onTap) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(20),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
          decoration: BoxDecoration(border: Border.all(color: sel ? AppColors.accent : AppColors.divider), borderRadius: BorderRadius.circular(20)),
          child: Text(label, style: TextStyle(fontSize: 12, color: onTap == null ? AppColors.textMuted(0.35) : (sel ? AppColors.accent : AppColors.text))),
        ),
      ),
    );
  }

  void _submit() {
    final details = <String, dynamic>{'notes': notes.text.trim(), 'remarks': notes.text.trim()};
    if (status == 'gone_for_service' || status == 'in_house_repair') {
      // Same structured shape the edit-status-details sheet reads back
      // (serviceCenterSource/Id/Name/Phone/Address, engineerName) — so an update
      // made here shows the registered centre correctly if it's edited later.
      if (serviceCenterMode == 'registered' && _selectedServiceCenterId != null) {
        final sc = _serviceCenters.firstWhere((s) => recordId(s) == _selectedServiceCenterId, orElse: () => {});
        details.addAll({
          'serviceCenterSource': 'registered',
          'serviceCenterId': recordId(sc),
          'serviceCenterName': sc['name'],
          'serviceCenterPhone': sc['phone'] ?? '',
          'serviceCenterAddress': sc['address'] ?? '',
          'address': sc['address'] ?? '',
          'engineerName': sc['name'],
        });
      } else {
        details.addAll({
          'serviceCenterSource': 'manual',
          'serviceCenterName': serviceCenter.text.trim(),
          'serviceCenterPhone': manualScPhone.text.trim(),
          'serviceCenterAddress': manualScAddress.text.trim(),
          'address': manualScAddress.text.trim(),
          'engineerName': serviceCenter.text.trim(),
        });
      }
      details.addAll({
        'docketNumber': tracking.text.trim(),
        'trackingNumber': tracking.text.trim(),
        'courierName': courierName.text.trim(),
        if (status == 'gone_for_service') 'outboundCourierCharge': num.tryParse(courierCharge.text.trim()) ?? 0,
      });
    }
    if (status == 'back_from_service') {
      details.addAll({
        'inboundDocketNumber': tracking.text.trim(),
        'docketNumber': tracking.text.trim(),
        'courierName': courierName.text.trim(),
        'inboundCourierCharge': num.tryParse(courierCharge.text.trim()) ?? 0,
        'courierCharge': num.tryParse(courierCharge.text.trim()) ?? 0,
        'serviceChargeOnReturn': num.tryParse(serviceChargeReturn.text.trim()) ?? 0,
      });
    }
    if (status == 'closed') {
      details['resolution'] = resolution;
      details['handoverNotes'] = notes.text.trim();
    }
    if (status == 'closed' && resolution == 'repaired') {
      details.addAll({
        'repairCost': num.tryParse(repairCost.text.trim()) ?? 0,
        'totalAmount': num.tryParse(repairCost.text.trim()) ?? 0,
      });
    }
    if (isReplacement) {
      details.addAll({
        'repairCost': num.tryParse(repairCost.text.trim()) ?? 0,
        'customerPayableCharge': num.tryParse(repairCost.text.trim()) ?? 0,
        'chargeNotes': notes.text.trim(),
      });
      if (isSingle) {
        if (widget.stockEnabled && replacementSource == 'stock' && _selectedStockId != null) {
          details['replacementStockId'] = _selectedStockId;
        } else if (newSerial.text.trim().isNotEmpty) {
          details['replacements'] = [
            {'oldSerial': widget.serialNumbers.first, 'newSerial': newSerial.text.trim()},
          ];
        }
      }
    }
    if (status == 'closed' || status == 'same_day_replacement') {
      if (paymentAmount.text.trim().isNotEmpty) details['amountCollectedNow'] = num.tryParse(paymentAmount.text.trim()) ?? 0;
      details['paymentMode'] = paymentMode;
      details['paymentReference'] = paymentReference.text.trim();
    }
    Navigator.of(context).pop(StatusUpdateResult(status, otp.text.trim(), details));
  }
}
