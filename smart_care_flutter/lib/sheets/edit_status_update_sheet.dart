import 'package:flutter/material.dart';

import '../core/helpers.dart';
import '../dashboard/firm/firm_data.dart';
import '../theme/app_theme.dart';
import '../theme/ph_icons.dart';
import '../widgets/common.dart';
import '../widgets/sheet_scaffold.dart';

const _kPrimaryDetailKeys = [
  'handoverNotes', 'partsAndServices', 'serviceCharge', 'totalAmount', 'customerPayableCharge',
  'chargeNotes', 'replacements', 'reason', 'from', 'to', 'notes', 'address', 'engineerName',
  'billDetails', 'finalEstimate', 'item', 'serviceCenterSource', 'serviceCenterId',
  'serviceCenterName', 'serviceCenterPhone', 'serviceCenterAddress',
];
const _kStandardFields = ['address', 'engineerName', 'billDetails', 'finalEstimate'];

/// Corrects the *status-specific* fields on a past status-update log entry
/// — mirrors the website's `EditStatusUpdateModal`, which is far richer
/// than a plain notes edit: parts/cost breakdown for a closed+repaired
/// entry, replacement serials for same_day_replacement, the service-centre
/// picker for gone_for_service/in_house_repair, the rejection reason, or
/// (for any other status) the handful of free-form fields the original
/// update carried. See `PUT /api/employee/service-requests/{id}/status/{updateId}`.
Future<bool> showEditStatusUpdateSheet(
  BuildContext context, {
  required FirmData d,
  required String serviceId,
  required Map<String, dynamic> update,
}) async {
  final result = await showScSheet<bool>(
    context,
    title: 'Edit status details',
    subtitle: labelize('${update['status'] ?? ''}'),
    child: _EditStatusUpdateForm(d: d, serviceId: serviceId, update: update),
  );
  return result ?? false;
}

class _EditStatusUpdateForm extends StatefulWidget {
  const _EditStatusUpdateForm({required this.d, required this.serviceId, required this.update});
  final FirmData d;
  final String serviceId;
  final Map<String, dynamic> update;

  @override
  State<_EditStatusUpdateForm> createState() => _EditStatusUpdateFormState();
}

class _EditStatusUpdateFormState extends State<_EditStatusUpdateForm> {
  late final String status = '${widget.update['status'] ?? ''}';
  late final Map<String, dynamic> existing = Map<String, dynamic>.from(widget.update['details'] as Map? ?? {});

  bool _loading = true;
  bool _saving = false;
  String? _companyId;
  List<String> _allSerials = [];

  // closed
  final handoverNotes = TextEditingController();
  final parts = <_Part>[];
  // same_day_replacement
  final replacements = <String, TextEditingController>{};
  // rejected_for_service
  final reason = TextEditingController();
  // gone_for_service / in_house_repair
  String serviceCenterMode = 'manual';
  List<Map<String, dynamic>> serviceCenters = [];
  String? selectedServiceCenterId;
  final manualScName = TextEditingController();
  final manualScPhone = TextEditingController();
  final manualScAddress = TextEditingController();
  // closed + same_day_replacement charge
  final customerPayableCharge = TextEditingController();
  final chargeNotes = TextEditingController();
  // default-branch standard fields
  final standardFields = <String, TextEditingController>{};
  Map<String, List<String>> suggestions = {};
  // custom fields
  final customFields = <_KeyValue>[];

  bool get isCloseOrReplace => status == 'closed' || status == 'same_day_replacement';

  @override
  void initState() {
    super.initState();
    handoverNotes.text = '${existing['handoverNotes'] ?? ''}';
    reason.text = '${existing['reason'] ?? ''}';
    customerPayableCharge.text = existing['customerPayableCharge'] != null ? '${existing['customerPayableCharge']}' : '';
    chargeNotes.text = '${existing['chargeNotes'] ?? ''}';
    final existingParts = (existing['partsAndServices'] as List?) ?? [];
    if (existingParts.isEmpty) {
      parts.add(_Part());
    } else {
      for (final p in existingParts) {
        final part = _Part();
        part.name.text = '${(p as Map)['name'] ?? ''}';
        part.cost.text = '${p['cost'] ?? ''}';
        parts.add(part);
      }
    }
    for (final key in _kStandardFields) {
      if (existing.containsKey(key)) standardFields[key] = TextEditingController(text: '${existing[key] ?? ''}');
    }
    for (final e in existing.entries) {
      if (!_kPrimaryDetailKeys.contains(e.key)) {
        customFields.add(_KeyValue(e.key, '${e.value}'));
      }
    }
    _load();
  }

  Future<void> _load() async {
    try {
      final res = await widget.d.session.api.request('GET', '/api/employee/service-requests/${widget.serviceId}');
      final r = res.data as Map;
      final products = (r['servicedProducts'] as List? ?? []).cast<Map>();
      final serials = <String>[];
      final targetSerial = '${existing['item'] ?? ''}';
      for (final p in products) {
        final items = (p['items'] as List? ?? []).cast<Map>();
        for (final it in items) {
          final sn = '${it['serialNumber'] ?? ''}';
          if (sn.isNotEmpty) serials.add(sn);
        }
        if (targetSerial.isNotEmpty && items.any((it) => it['serialNumber'] == targetSerial)) {
          _companyId = p['companyId']?.toString();
        }
      }
      _allSerials = serials;
      final existingReplacements = (existing['replacements'] as List?) ?? [];
      final replacementMap = {for (final r in existingReplacements) '${(r as Map)['oldSerial']}': '${r['newSerial'] ?? ''}'};
      for (final sn in _allSerials) {
        replacements[sn] = TextEditingController(text: replacementMap[sn] ?? '');
      }

      if (status == 'gone_for_service' || status == 'in_house_repair') {
        if (widget.d.session.moduleOn('service-centers')) {
          try {
            final scRes = await widget.d.session.api.request('GET', '/api/firm-admin/service-contacts');
            serviceCenters = normalizeItems(scRes.data);
          } catch (_) {}
        }
        final source = existing['serviceCenterSource'];
        final id = existing['serviceCenterId'];
        if (source == 'registered' && id != null) {
          serviceCenterMode = 'registered';
          selectedServiceCenterId = '$id';
        } else {
          serviceCenterMode = 'manual';
          manualScName.text = '${existing['serviceCenterName'] ?? existing['engineerName'] ?? ''}';
          manualScPhone.text = '${existing['serviceCenterPhone'] ?? ''}';
          manualScAddress.text = '${existing['serviceCenterAddress'] ?? existing['address'] ?? ''}';
        }
      }

      if (!isCloseOrReplace && status != 'rejected_for_service' && status != 'gone_for_service' && status != 'in_house_repair' && _companyId != null) {
        try {
          final commonRes = await widget.d.session.api.request('GET', '/api/firm-admin/companies/$_companyId/common-details');
          final data = Map<String, dynamic>.from(commonRes.data as Map? ?? {});
          final forStatus = Map<String, dynamic>.from(data[status] as Map? ?? {});
          suggestions = forStatus.map((k, v) => MapEntry(k, v is List ? v.cast<String>() : ['$v']));
        } catch (_) {}
      }
    } catch (e) {
      widget.d.session.showToast(friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return const Padding(padding: EdgeInsets.symmetric(vertical: 40), child: Center(child: CircularProgressIndicator()));
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ..._statusFields(),
        const SizedBox(height: 18),
        SectionLabel('Custom details', padding: const EdgeInsets.only(bottom: 8)),
        ...customFields.asMap().entries.map((e) => Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Row(children: [
                Expanded(child: ScField(label: 'Detail name', controller: e.value.key)),
                const SizedBox(width: 8),
                Expanded(child: ScField(label: 'Detail value', controller: e.value.value)),
                IconButton(icon: const Icon(PhosphorIconsRegular.trash, size: 17, color: AppColors.dangerText), onPressed: () => setState(() => customFields.removeAt(e.key))),
              ]),
            )),
        TextButton.icon(
          onPressed: () => setState(() => customFields.add(_KeyValue('', ''))),
          icon: const Icon(PhosphorIconsRegular.plusCircle, size: 15, color: AppColors.accent),
          label: const Text('Add detail', style: TextStyle(fontSize: 12, color: AppColors.accent)),
          style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap),
        ),
        const SizedBox(height: 18),
        ScButton(label: _saving ? 'Saving…' : 'Save changes', expand: true, onTap: _saving ? null : _submit),
      ],
    );
  }

  List<Widget> _statusFields() {
    switch (status) {
      case 'closed':
        return [
          ScField(label: 'Handover notes', controller: handoverNotes, maxLines: 3),
          const SizedBox(height: 14),
          SectionLabel('Parts & service charges', padding: const EdgeInsets.only(bottom: 8)),
          ...parts.asMap().entries.map((e) => Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Row(children: [
                  Expanded(flex: 2, child: ScField(label: 'Part / service', controller: e.value.name)),
                  const SizedBox(width: 8),
                  Expanded(child: ScField(label: 'Cost (₹)', controller: e.value.cost)),
                  IconButton(icon: const Icon(PhosphorIconsRegular.trash, size: 17, color: AppColors.dangerText), onPressed: () => setState(() => parts.removeAt(e.key))),
                ]),
              )),
          TextButton.icon(
            onPressed: () => setState(() => parts.add(_Part())),
            icon: const Icon(PhosphorIconsRegular.plusCircle, size: 15, color: AppColors.accent),
            label: const Text('Add part', style: TextStyle(fontSize: 12, color: AppColors.accent)),
            style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap),
          ),
          const SizedBox(height: 14),
          _chargeFields(),
        ];
      case 'same_day_replacement':
        return [
          const SectionLabel('Replacement serial numbers', padding: EdgeInsets.only(bottom: 8)),
          if (_allSerials.isEmpty) Text('No items found on this request.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.6))),
          ..._allSerials.map((sn) => Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: ScField(label: 'New serial for $sn', controller: replacements[sn]!, scan: true),
              )),
          const SizedBox(height: 4),
          _chargeFields(),
        ];
      case 'rejected_for_service':
        return [ScField(label: 'Reason for rejection', controller: reason, maxLines: 3)];
      case 'gone_for_service':
      case 'in_house_repair':
        return [
          SectionLabel(status == 'gone_for_service' ? 'Sent to service centre' : 'Repairing service centre', padding: const EdgeInsets.only(bottom: 8)),
          Row(children: [
            if (widget.d.session.moduleOn('service-centers')) ...[
              _chip('Choose registered', serviceCenterMode == 'registered', serviceCenters.isEmpty ? null : () => setState(() => serviceCenterMode = 'registered')),
              const SizedBox(width: 8),
            ],
            _chip('Manual entry', serviceCenterMode == 'manual', () => setState(() => serviceCenterMode = 'manual')),
          ]),
          const SizedBox(height: 12),
          if (serviceCenterMode == 'registered')
            serviceCenters.isEmpty
                ? Text('No registered service centres.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.6)))
                : Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: serviceCenters.map((sc) {
                      final id = recordId(sc);
                      final sel = id == selectedServiceCenterId;
                      return Material(
                        color: Colors.transparent,
                        child: InkWell(
                          onTap: () => setState(() => selectedServiceCenterId = id),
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
            ScField(label: 'Service centre name', controller: manualScName),
            const SizedBox(height: 10),
            ScField(label: 'Phone', controller: manualScPhone),
            const SizedBox(height: 10),
            ScField(label: 'Address', controller: manualScAddress, maxLines: 3),
          ],
        ];
      default:
        if (standardFields.isEmpty) {
          return [Text('No standard details to edit. Manage custom details below.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.6)))];
        }
        return standardFields.entries.map((e) {
          final sugg = suggestions[e.key] ?? [];
          return Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                ScField(label: labelize(e.key), controller: e.value),
                if (sugg.isNotEmpty) ...[
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: sugg.map((s) => ActionChip(label: Text(s, style: const TextStyle(fontSize: 11)), onPressed: () => setState(() => e.value.text = s))).toList(),
                  ),
                ],
              ],
            ),
          );
        }).toList();
    }
  }

  Widget _chargeFields() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (status == 'closed') ...[
          Align(
            alignment: Alignment.centerRight,
            child: Text('Parts total: ${formatRupees(_partsTotal().toStringAsFixed(2))}', style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
          ),
          const SizedBox(height: 10),
        ],
        ScField(label: 'Additional payable charge (₹)', controller: customerPayableCharge),
        const SizedBox(height: 10),
        ScField(label: 'Charge notes', controller: chargeNotes),
      ],
    );
  }

  double _partsTotal() => parts.fold(0.0, (sum, p) => sum + (double.tryParse(p.cost.text.trim()) ?? 0));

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

  Future<void> _submit() async {
    final finalDetails = <String, dynamic>{};
    switch (status) {
      case 'closed':
        finalDetails['handoverNotes'] = handoverNotes.text.trim();
        finalDetails['partsAndServices'] = parts.where((p) => p.name.text.trim().isNotEmpty && p.cost.text.trim().isNotEmpty).map((p) => {'name': p.name.text.trim(), 'cost': p.cost.text.trim()}).toList();
        finalDetails['totalAmount'] = _partsTotal().toStringAsFixed(2);
        finalDetails['customerPayableCharge'] = num.tryParse(customerPayableCharge.text.trim()) ?? 0;
        finalDetails['chargeNotes'] = chargeNotes.text.trim();
      case 'same_day_replacement':
        finalDetails['replacements'] = replacements.entries.where((e) => e.value.text.trim().isNotEmpty).map((e) => {'oldSerial': e.key, 'newSerial': e.value.text.trim()}).toList();
        finalDetails['customerPayableCharge'] = num.tryParse(customerPayableCharge.text.trim()) ?? 0;
        finalDetails['chargeNotes'] = chargeNotes.text.trim();
      case 'rejected_for_service':
        finalDetails['reason'] = reason.text.trim();
      case 'gone_for_service':
      case 'in_house_repair':
        if (serviceCenterMode == 'registered') {
          final sc = serviceCenters.firstWhere((s) => recordId(s) == selectedServiceCenterId, orElse: () => {});
          if (sc.isEmpty) {
            widget.d.session.showToast('Please select a registered service centre.', error: true);
            return;
          }
          finalDetails.addAll({
            'serviceCenterSource': 'registered',
            'serviceCenterId': recordId(sc),
            'serviceCenterName': sc['name'],
            'serviceCenterPhone': sc['phone'] ?? '',
            'serviceCenterAddress': sc['address'] ?? '',
            'address': sc['address'] ?? '',
            'engineerName': sc['name'],
          });
        } else {
          if (manualScName.text.trim().isEmpty) {
            widget.d.session.showToast('Please enter the service centre name.', error: true);
            return;
          }
          finalDetails.addAll({
            'serviceCenterSource': 'manual',
            'serviceCenterName': manualScName.text.trim(),
            'serviceCenterPhone': manualScPhone.text.trim(),
            'serviceCenterAddress': manualScAddress.text.trim(),
            'address': manualScAddress.text.trim(),
            'engineerName': manualScName.text.trim(),
          });
        }
      default:
        for (final e in standardFields.entries) {
          finalDetails[e.key] = e.value.text.trim();
        }
    }
    for (final f in customFields) {
      if (f.key.text.trim().isNotEmpty) finalDetails[f.key.text.trim()] = f.value.text.trim();
    }
    if (existing['from'] != null) finalDetails['from'] = existing['from'];
    if (existing['to'] != null) finalDetails['to'] = existing['to'];
    if (existing['item'] != null) finalDetails['item'] = existing['item'];

    setState(() => _saving = true);
    final updateId = widget.update['id'] ?? widget.update['_id'];
    final ok = await widget.d.send(
      'PUT',
      '/api/employee/service-requests/${widget.serviceId}/status/$updateId',
      body: {'details': finalDetails},
      success: 'Status details updated.',
      refresh: false,
    );
    if (ok && _companyId != null && finalDetails.isNotEmpty) {
      final companyId = _companyId!;
      final finalStatus = status;
      final payload = Map<String, dynamic>.from(finalDetails);
      Future(() async {
        try {
          await widget.d.session.api.request('POST', '/api/firm-admin/companies/$companyId/common-details', body: {'status': finalStatus, 'details': payload});
        } catch (_) {}
      });
    }
    if (!mounted) return;
    if (ok) {
      Navigator.of(context).pop(true);
    } else {
      setState(() => _saving = false);
    }
  }
}

class _Part {
  final name = TextEditingController();
  final cost = TextEditingController();
}

class _KeyValue {
  _KeyValue(String k, String v)
      : key = TextEditingController(text: k),
        value = TextEditingController(text: v);
  final TextEditingController key;
  final TextEditingController value;
}
