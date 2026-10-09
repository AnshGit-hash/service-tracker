import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:provider/provider.dart';

import '../../core/helpers.dart';
import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/dynamic_form_sheet.dart';
import '../shared/error_retry.dart';

/// Full installation lifecycle — mirrors the website's `InstallationDetailsModal`
/// plus the actions scattered across its office (Assign/Bill/Payment/Complete
/// buttons directly on the list card and in the details modal) and engineer
/// (Start Work / Bill & Items / Record Payment / Complete on their own card)
/// dashboards. One shared screen for both roles, same as OnsiteDetailScreen —
/// which action shows depends on role and `status`:
///
///  - office, active: Assign/Reassign, Bill & Items, Record Payment, Complete
///  - engineer, assigned: Start Work
///  - engineer, in_progress: Bill & Items, Record Payment, Complete
///
/// See API_REFERENCE.md `installation` / lib/services/installation.service.ts.
class InstallationDetailScreen extends StatefulWidget {
  const InstallationDetailScreen({super.key, required this.installation});
  final Map<String, dynamic> installation;

  @override
  State<InstallationDetailScreen> createState() => _InstallationDetailScreenState();
}

class _InstallationDetailScreenState extends State<InstallationDetailScreen> {
  late Map<String, dynamic> _inst = widget.installation;
  bool _loading = false;
  String? _error;
  bool _busy = false;

  String get _id => recordId(_inst);
  String get _status => '${_inst['status'] ?? 'scheduled'}';
  bool get _isActive => _status != 'completed' && _status != 'cancelled';

  Future<void> _load() async {
    setState(() => _loading = true);
    final session = context.read<AppSession>();
    try {
      final res = await session.api.request('GET', '/api/installation/requests/$_id');
      if (mounted) setState(() => _inst = Map<String, dynamic>.from(res.data as Map));
      _error = null;
    } catch (e) {
      _error = friendlyError(e);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final session = context.watch<AppSession>();
    final isEngineer = session.user?.role == 'engineer';
    final customer = (_inst['customerDetails'] as Map?) ?? const {};
    final engineers = (_inst['assignedEngineers'] as List? ?? []).cast<Map>();
    final items = (_inst['items'] as List? ?? []).cast<Map>();
    final payments = (_inst['payments'] as List? ?? []).cast<Map>();
    final logs = (_inst['logs'] as List? ?? []).cast<Map>();
    final totalCollected = payments.fold<num>(0, (sum, p) => sum + ((p['amount'] as num?) ?? 0));
    final totalCharge = (_inst['totalCharge'] as num?) ?? 0;

    return Scaffold(
      appBar: AppHeader(title: '${_inst['installationCode'] ?? 'Installation'}', subtitle: '${customer['name'] ?? ''}'),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
          children: [
            if (_error != null) ...[
              ErrorRetry(message: _error!, onRetry: _load),
              const SizedBox(height: 14),
            ],
            Row(children: [ScTag.status(_status), const Spacer(), if (_loading) const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))]),
            const SizedBox(height: 18),
            const SectionLabel('Customer'),
            FactCard(rows: [
              FactRow(k: 'Name', v: '${customer['name'] ?? '—'}'),
              FactRow(k: 'Phone', v: '${customer['phone'] ?? '—'}'),
              if ('${customer['alternatePhone'] ?? ''}'.isNotEmpty) FactRow(k: 'Alt. phone', v: '${customer['alternatePhone']}'),
              FactRow(k: 'Address', v: '${customer['address'] ?? '—'}'),
              if ('${customer['pincode'] ?? ''}'.isNotEmpty) FactRow(k: 'Pincode', v: '${customer['pincode']}'),
            ]),
            const SizedBox(height: 18),
            const SectionLabel('Assignment'),
            FactCard(rows: [
              FactRow(k: 'Engineers', v: engineers.isEmpty ? 'Unassigned' : engineers.map((e) => '${e['engineerName']}').join(' & ')),
              FactRow(k: 'Warranty', v: '${_inst['warrantyMonths'] ?? 36} months from installation date'),
              FactRow(k: 'Installation date', v: formatDate(_inst['installationDate'])),
            ]),
            const SizedBox(height: 18),
            const SectionLabel('Installed items'),
            if (items.isEmpty)
              Text('No items recorded yet.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.5)))
            else
              ...items.map((it) => Padding(
                    padding: const EdgeInsets.only(bottom: 7),
                    child: Container(
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.sm), border: Border.all(color: AppColors.neutral800)),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('${it['productName'] ?? ''}${'${it['model'] ?? ''}'.isNotEmpty ? ' (${it['model']})' : ''}', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500)),
                          Text('SN: ${it['serialNumber'] ?? ''}', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.55))),
                          if ('${it['notes'] ?? ''}'.isNotEmpty) Text('${it['notes']}', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.55))),
                        ],
                      ),
                    ),
                  )),
            if (_inst['billUrl'] != null) ...[
              const SizedBox(height: 8),
              ScButton(label: 'View uploaded bill', icon: PhosphorIconsRegular.fileText, kind: ScButtonKind.secondary, expand: true, onTap: () => openExternalUrl(context, '${_inst['billUrl']}')),
            ],
            const SizedBox(height: 18),
            const SectionLabel('Payments'),
            if (payments.isEmpty)
              Text('No payments recorded yet.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.5)))
            else
              ...payments.map((p) => Padding(
                    padding: const EdgeInsets.only(bottom: 7),
                    child: FactRow(k: '${formatRupees(p['amount'])} · ${labelize('${p['paymentMode'] ?? ''}')}', v: formatDate(p['collectedAt'])),
                  )),
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Text(
                'Total collected: ${formatRupees(totalCollected)}${totalCharge > 0 ? ' of ${formatRupees(totalCharge)}' : ''}',
                style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
              ),
            ),
            if (_isActive) ...[
              const SizedBox(height: 22),
              ..._actions(session, isEngineer),
            ],
            const SizedBox(height: 22),
            const SectionLabel('Lifecycle timeline'),
            ..._timeline(logs),
          ],
        ),
      ),
    );
  }

  /// Newest-first log list — mirrors the website's Lifecycle Timeline card.
  List<Widget> _timeline(List<Map> logs) {
    if (logs.isEmpty) return [Text('No lifecycle logs available.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.5)))];
    final sorted = [...logs]..sort((a, b) => '${b['updatedAt']}'.compareTo('${a['updatedAt']}'));
    return sorted
        .map((l) => Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(children: [ScTag.status('${l['status'] ?? ''}', small: true), const SizedBox(width: 8), Text(formatDate(l['updatedAt']), style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.45)))]),
                  if ('${l['notes'] ?? ''}'.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 4), child: Text('${l['notes']}', style: const TextStyle(fontSize: 12.5))),
                ],
              ),
            ))
        .toList();
  }

  List<Widget> _actions(AppSession session, bool isEngineer) {
    final actions = <Widget>[];
    void add(Widget w) {
      actions.add(w);
      actions.add(const SizedBox(height: 9));
    }

    if (isEngineer) {
      if (_status == 'assigned') {
        add(ScButton(label: 'Start work', icon: PhosphorIconsRegular.play, expand: true, onTap: _busy ? null : _startWork));
      } else if (_status == 'in_progress') {
        add(ScButton(label: 'Bill & items', icon: PhosphorIconsRegular.upload, kind: ScButtonKind.secondary, expand: true, onTap: _busy ? null : _billAndItems));
        add(ScButton(label: 'Record payment', icon: PhosphorIconsRegular.wallet, kind: ScButtonKind.secondary, expand: true, onTap: _busy ? null : _recordPayment));
        add(ScButton(label: 'Complete', icon: PhosphorIconsRegular.checkCircle, expand: true, onTap: _busy ? null : _complete));
      }
    } else {
      final engineers = (_inst['assignedEngineers'] as List? ?? []);
      add(ScButton(label: engineers.isEmpty ? 'Assign engineers' : 'Reassign engineers', icon: PhosphorIconsRegular.userPlus, kind: ScButtonKind.secondary, expand: true, onTap: _busy ? null : _assign));
      add(ScButton(label: 'Bill & items', icon: PhosphorIconsRegular.upload, kind: ScButtonKind.secondary, expand: true, onTap: _busy ? null : _billAndItems));
      add(ScButton(label: 'Record payment', icon: PhosphorIconsRegular.wallet, kind: ScButtonKind.secondary, expand: true, onTap: _busy ? null : _recordPayment));
      add(ScButton(label: 'Complete', icon: PhosphorIconsRegular.checkCircle, expand: true, onTap: _busy ? null : _complete));
    }
    return actions;
  }

  Future<void> _startWork() async {
    setState(() => _busy = true);
    final session = context.read<AppSession>();
    try {
      await session.api.request('POST', '/api/installation/requests/$_id/status', body: {'status': 'in_progress'});
      session.showToast('Work started.');
      await _load();
    } catch (e) {
      session.showToast(friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _assign() async {
    final session = context.read<AppSession>();
    setState(() => _busy = true);
    List<Map<String, dynamic>> engineers = [];
    try {
      final res = await session.api.request('GET', '/api/firm-admin/engineers');
      engineers = normalizeItems(res.data).where((e) => '${e['status']}' == 'active').toList();
    } catch (e) {
      session.showToast(friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
    if (!mounted) return;
    if (engineers.isEmpty) {
      session.showToast('No active engineers found.', error: true);
      return;
    }
    final currentIds = (_inst['assignedEngineers'] as List? ?? []).map((e) => '${(e as Map)['engineerId']}').toSet();
    final picked = await showDialog<Set<String>>(
      context: context,
      builder: (context) => _EngineerPickerDialog(engineers: engineers, initial: currentIds, code: '${_inst['installationCode'] ?? ''}'),
    );
    if (picked == null || picked.isEmpty || !mounted) return;
    setState(() => _busy = true);
    try {
      await session.api.request('POST', '/api/installation/requests/$_id/assign', body: {'engineerIds': picked.toList()});
      session.showToast('Engineers assigned.');
      await _load();
    } catch (e) {
      session.showToast(friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _billAndItems() async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => _InstallationBillItemsScreen(installation: _inst)));
    await _load();
  }

  Future<void> _recordPayment() async {
    final session = context.read<AppSession>();
    final payments = (_inst['payments'] as List? ?? []).cast<Map>();
    final alreadyCollected = payments.fold<num>(0, (sum, p) => sum + ((p['amount'] as num?) ?? 0));
    final totalCharge = (_inst['totalCharge'] as num?) ?? 0;
    final body = await showDynamicFormSheet(
      context,
      title: 'Record payment',
      subtitle: totalCharge > 0 ? '${formatRupees(alreadyCollected)} of ${formatRupees(totalCharge)} collected so far.' : (alreadyCollected > 0 ? '${formatRupees(alreadyCollected)} collected so far.' : null),
      submitLabel: 'Record payment',
      fields: const [
        FieldSpec('amount', 'Amount (₹)', required: true),
        FieldSpec('paymentMode', 'Payment mode', options: ['cash', 'upi', 'card', 'bank_transfer', 'cheque', 'other']),
        FieldSpec('paymentReference', 'Reference (optional)'),
        FieldSpec('notes', 'Notes (optional)'),
      ],
    );
    if (body == null || !mounted) return;
    final amount = num.tryParse(body['amount']?.trim() ?? '') ?? 0;
    if (amount <= 0) {
      session.showToast('Enter a valid amount.', error: true);
      return;
    }
    setState(() => _busy = true);
    try {
      await session.api.request('POST', '/api/installation/requests/$_id/payment', body: {
        'amount': amount,
        'paymentMode': body['paymentMode'],
        'paymentReference': body['paymentReference'],
        'notes': body['notes'],
      });
      session.showToast('Payment recorded.');
      await _load();
    } catch (e) {
      session.showToast(friendlyError(e), error: true);
      // A timeout may have recorded the payment: refresh so it is visible before anyone retries.
      if (e is TimeoutException && mounted) await _load();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _complete() async {
    final items = (_inst['items'] as List? ?? []);
    final session = context.read<AppSession>();
    if (items.isEmpty) {
      session.showToast('Record at least one installed item first (Bill & items).', error: true);
      return;
    }
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        backgroundColor: AppColors.surface,
        title: const Text('Complete this installation?'),
        content: const Text('This starts the warranty clock and can\'t be undone.'),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('Cancel')),
          TextButton(onPressed: () => Navigator.of(context).pop(true), child: const Text('Complete')),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    setState(() => _busy = true);
    try {
      await session.api.request('POST', '/api/installation/requests/$_id/complete', body: {});
      session.showToast('Installation completed — warranty clock started.');
      await _load();
    } catch (e) {
      session.showToast(friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }
}

class _EngineerPickerDialog extends StatefulWidget {
  const _EngineerPickerDialog({required this.engineers, required this.initial, required this.code});
  final List<Map<String, dynamic>> engineers;
  final Set<String> initial;
  final String code;

  @override
  State<_EngineerPickerDialog> createState() => _EngineerPickerDialogState();
}

class _EngineerPickerDialogState extends State<_EngineerPickerDialog> {
  static const _max = 2;
  late final Set<String> _selected = {...widget.initial};

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      backgroundColor: AppColors.surface,
      title: const Text('Assign engineers'),
      content: SizedBox(
        width: double.maxFinite,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('Pick up to $_max engineers for ${widget.code}.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.6))),
              const SizedBox(height: 10),
              ...widget.engineers.map((e) {
                final id = recordId(e);
                final sel = _selected.contains(id);
                return CheckboxListTile(
                  value: sel,
                  contentPadding: EdgeInsets.zero,
                  dense: true,
                  title: Text('${e['name']} (${e['phone']})', style: const TextStyle(fontSize: 13)),
                  subtitle: [e['area'], e['pincode']].where((v) => '${v ?? ''}'.trim().isNotEmpty).isEmpty ? null : Text([e['area'], e['pincode']].where((v) => '${v ?? ''}'.trim().isNotEmpty).join(' · '), style: const TextStyle(fontSize: 11)),
                  onChanged: (v) => setState(() {
                    if (v == true) {
                      if (_selected.length >= _max) {
                        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('At most $_max engineers can be assigned.')));
                        return;
                      }
                      _selected.add(id);
                    } else {
                      _selected.remove(id);
                    }
                  }),
                );
              }),
            ],
          ),
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('Cancel')),
        TextButton(onPressed: _selected.isEmpty ? null : () => Navigator.of(context).pop(_selected), child: const Text('Confirm')),
      ],
    );
  }
}

/// Bill photo upload + type-in installed-item rows — mirrors the website's
/// `InstallationBillUploadModal`, which saves the bill and the items as two
/// separate steps against the bill/items endpoints.
class _InstallationBillItemsScreen extends StatefulWidget {
  const _InstallationBillItemsScreen({required this.installation});
  final Map<String, dynamic> installation;

  @override
  State<_InstallationBillItemsScreen> createState() => _InstallationBillItemsScreenState();
}

class _ItemRow {
  final product = TextEditingController();
  final model = TextEditingController();
  final serial = TextEditingController();
  final notes = TextEditingController();
}

class _InstallationBillItemsScreenState extends State<_InstallationBillItemsScreen> {
  late String? _billUrl = widget.installation['billUrl'] as String?;
  bool _uploadingBill = false;
  bool _savingItems = false;
  late final List<_ItemRow> _items = () {
    final existing = (widget.installation['items'] as List? ?? []).cast<Map>();
    if (existing.isEmpty) return [_ItemRow()];
    return existing.map((it) {
      final row = _ItemRow();
      row.product.text = '${it['productName'] ?? ''}';
      row.model.text = '${it['model'] ?? ''}';
      row.serial.text = '${it['serialNumber'] ?? ''}';
      row.notes.text = '${it['notes'] ?? ''}';
      return row;
    }).toList();
  }();

  String get _id => recordId(widget.installation);

  Future<void> _pickBill() async {
    final source = await showModalBottomSheet<ImageSource>(
      context: context,
      backgroundColor: AppColors.surface,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(leading: const Icon(PhosphorIconsRegular.camera), title: const Text('Take a photo'), onTap: () => Navigator.of(context).pop(ImageSource.camera)),
            ListTile(leading: const Icon(PhosphorIconsRegular.images), title: const Text('Choose from library'), onTap: () => Navigator.of(context).pop(ImageSource.gallery)),
          ],
        ),
      ),
    );
    if (source == null || !mounted) return;
    final session = context.read<AppSession>();
    XFile? picked;
    try {
      picked = await ImagePicker().pickImage(source: source, imageQuality: 85, maxWidth: 2000, maxHeight: 2000, requestFullMetadata: false);
    } on PlatformException {
      session.showToast("Couldn't open the camera or photo library.", error: true);
      return;
    }
    if (picked == null) return;
    setState(() => _uploadingBill = true);
    try {
      final bytes = await File(picked.path).readAsBytes();
      final uploadRes = await session.api.uploadBytes(path: '/api/upload', fieldName: 'file', fileName: picked.name, bytes: bytes, fields: const {'type': 'bills'});
      final url = uploadRes.data is Map ? '${(uploadRes.data as Map)['fileUrl'] ?? ''}' : '';
      if (url.isEmpty) throw Exception('The upload did not return a link.');
      await session.api.request('POST', '/api/installation/requests/$_id/bill', body: {'billUrl': url});
      if (mounted) setState(() => _billUrl = url);
      session.showToast('Bill uploaded — now enter what it shows below.');
    } catch (e) {
      session.showToast(friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _uploadingBill = false);
    }
  }

  Future<void> _saveItems() async {
    final session = context.read<AppSession>();
    final valid = _items.where((r) => r.product.text.trim().isNotEmpty && r.serial.text.trim().isNotEmpty).toList();
    if (valid.isEmpty) {
      session.showToast('Add at least one item with a product name and serial number.', error: true);
      return;
    }
    setState(() => _savingItems = true);
    try {
      await session.api.request('POST', '/api/installation/requests/$_id/items', body: {
        'items': valid.map((r) => {'productName': r.product.text.trim(), 'model': r.model.text.trim(), 'serialNumber': r.serial.text.trim(), 'notes': r.notes.text.trim()}).toList(),
      });
      session.showToast('${valid.length} installed item(s) recorded.');
      if (mounted) Navigator.of(context).pop(true);
    } catch (e) {
      session.showToast(friendlyError(e), error: true);
    } finally {
      if (mounted) setState(() => _savingItems = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppHeader(title: 'Bill & installed items', subtitle: '${widget.installation['installationCode'] ?? ''}'),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
        children: [
          const SectionLabel('Bill photo'),
          if (_billUrl != null) ...[
            ScButton(label: 'View uploaded bill', icon: PhosphorIconsRegular.fileText, kind: ScButtonKind.secondary, expand: true, onTap: () => openExternalUrl(context, _billUrl!)),
            const SizedBox(height: 9),
          ],
          ScButton(
            label: _uploadingBill ? 'Uploading…' : (_billUrl == null ? 'Take/choose bill photo' : 'Replace bill photo'),
            icon: PhosphorIconsRegular.upload,
            kind: ScButtonKind.secondary,
            expand: true,
            onTap: _uploadingBill ? null : _pickBill,
          ),
          const SizedBox(height: 22),
          const SectionLabel('Installed items (type in what the bill shows)'),
          ...List.generate(_items.length, (i) => _itemRow(i)),
          TextButton.icon(
            onPressed: () => setState(() => _items.add(_ItemRow())),
            icon: const Icon(PhosphorIconsRegular.plusCircle, size: 15, color: AppColors.accent),
            label: const Text('Add item', style: TextStyle(fontSize: 12, color: AppColors.accent)),
            style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: Size.zero, tapTargetSize: MaterialTapTargetSize.shrinkWrap),
          ),
          const SizedBox(height: 18),
          ScButton(label: _savingItems ? 'Saving…' : 'Save items', expand: true, onTap: _savingItems ? null : _saveItems),
        ],
      ),
    );
  }

  Widget _itemRow(int i) {
    final row = _items[i];
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(children: [
              Expanded(child: Text('Item ${i + 1}', style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w500))),
              if (_items.length > 1) IconButton(visualDensity: VisualDensity.compact, icon: const Icon(PhosphorIconsRegular.trash, size: 15, color: AppColors.dangerText), onPressed: () => setState(() => _items.removeAt(i))),
            ]),
            const SizedBox(height: 4),
            ScField(label: 'Product name', controller: row.product),
            const SizedBox(height: 8),
            Row(children: [
              Expanded(child: ScField(label: 'Model (optional)', controller: row.model)),
              const SizedBox(width: 9),
              Expanded(child: ScField(label: 'Serial number', controller: row.serial, monospace: true, scan: true)),
            ]),
            const SizedBox(height: 8),
            ScField(label: 'Notes (optional)', controller: row.notes),
          ],
        ),
      ),
    );
  }
}
