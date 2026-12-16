import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/api_client.dart' show pathSeg;
import '../../core/helpers.dart';
import '../../core/rma_export.dart';
import '../../core/whatsapp.dart';
import '../shared/whatsapp_sheet.dart';
import '../../sheets/edit_status_update_sheet.dart';
import '../../sheets/status_update_sheet.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/sheet_scaffold.dart';
import '../shared/error_retry.dart';
import '../shared/service_timeline.dart';
import 'firm_data.dart';
import 'request_wizard_screen.dart';
import '../../widgets/pdf_viewer_screen.dart';

/// Full RMA detail — mirrors `ServiceRequestDetailsDialog` from the
/// original app (collectible/payment breakdown, items with per-item
/// status, status history, service-centre status history, record
/// payment) as a full screen instead of a desktop-style dialog.
class RequestDetailScreen extends StatefulWidget {
  const RequestDetailScreen({super.key, required this.id});
  final String id;
  @override
  State<RequestDetailScreen> createState() => _RequestDetailScreenState();
}

class _RequestDetailScreenState extends State<RequestDetailScreen> {
  Map<String, dynamic>? _r;
  bool _loading = true;
  String? _error;
  final Set<String> _selected = {};

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    final api = context.read<FirmData>().session.api;
    try {
      final res = await api.request('GET', '/api/employee/service-requests/${widget.id}');
      if (!mounted) return;
      setState(() => _r = Map<String, dynamic>.from(res.data as Map));
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) return const Scaffold(body: Center(child: CircularProgressIndicator()));
    if (_error != null || _r == null) {
      return Scaffold(appBar: const AppHeader(title: 'Request'), body: Center(child: ErrorRetry(message: _error ?? 'Not found', onRetry: _load)));
    }
    final r = _r!;
    final status = '${r['status'] ?? 'in_for_service'}';
    final products = (r['servicedProducts'] as List? ?? []).cast<Map>();
    final requester = r['requesterInfo'] as Map? ?? {};
    final collectible = (r['collectible'] as Map?) ??
        {
          'serviceCharge': r['overallServiceCharge'] ?? 0,
          'courierCharge': 0,
          'amountDue': r['overallServiceCharge'] ?? 0,
          'amountCollected': 0,
          'balanceDue': r['overallServiceCharge'] ?? 0,
        };
    final statusUpdates = (r['statusUpdates'] as List? ?? []).cast<Map>();
    final scUpdates = (r['serviceCenterStatusUpdates'] as List? ?? []).cast<Map>();
    final payments = (r['payments'] as List? ?? []).cast<Map>();
    final d = context.watch<FirmData>();

    return Scaffold(
      appBar: AppHeader(
        title: '${r['rmaCode'] ?? ''}',
        subtitle: '${requester['name'] ?? ''} · ${formatDate(r['createdAt'])}',
        actions: [
          ScIconButton(icon: PhosphorIconsRegular.filePdf, onTap: () => _documents(r)),
          ScIconButton(icon: PhosphorIconsRegular.fileXls, onTap: () => _export(d, r)),
          // Long-press to resend for a past status instead of the latest one —
          // matches the website's "Resend Notification" dropdown, which offers
          // every status this RMA has actually reached, not just the current one.
          GestureDetector(
            onLongPress: () => _resendForPastStatus(d, statusUpdates),
            child: ScIconButton(
              icon: PhosphorIconsRegular.chatCircleDots,
              onTap: () => showWhatsAppSheet(
                context,
                title: 'WhatsApp update',
                message: rmaStatusMessage(r, firmName: d.session.user?.firmName, trackUrl: d.session.trackUrl),
                phone: '${requester['phone'] ?? ''}',
                sendViaServer: () => _resendNotification(d),
              ),
            ),
          ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
          children: [
            Row(children: [
              ScTag.status(status, rma: true),
              const SizedBox(width: 10),
              Text('${products.fold<int>(0, (a, p) => a + ((p['items'] as List?)?.length ?? 0))} ${products.fold<int>(0, (a, p) => a + ((p['items'] as List?)?.length ?? 0)) == 1 ? 'item' : 'items'}', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.5))),
            ]),
            const SizedBox(height: 18),
            ServiceTimeline(status: status),
            const SizedBox(height: 18),
            _documentButtons(r),
            const SizedBox(height: 22),
            _collectibleCard(collectible),
            const SizedBox(height: 9),
            ScButton(label: 'Record payment', icon: PhosphorIconsRegular.receipt, kind: ScButtonKind.secondary, expand: true, onTap: () => _recordPayment(d)),
            const SizedBox(height: 22),
            const SectionLabel('Items'),
            ...products.map((p) => _productBlock(p)),
            const SizedBox(height: 8),
            ScButton(
              label: _selected.isEmpty ? 'Select items to update' : 'Update ${_selected.length} item${_selected.length == 1 ? '' : 's'}',
              icon: PhosphorIconsRegular.arrowsClockwise,
              expand: true,
              onTap: _selected.isEmpty ? null : () => _updateStatus(d),
            ),
            const SizedBox(height: 9),
            ScButton(label: 'Send digital-approval OTP', icon: PhosphorIconsRegular.password, kind: ScButtonKind.secondary, expand: true, onTap: _selected.isEmpty ? null : () => _sendOtp(d)),
            const SizedBox(height: 9),
            Row(children: [
              Expanded(
                child: ScButton(
                  label: 'Edit',
                  kind: ScButtonKind.secondary,
                  onTap: r['digitalApproval'] != null ? null : () async {
                        final firmData = context.read<FirmData>();
                        await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChangeNotifierProvider.value(value: firmData, child: RequestWizardScreen(initial: r))));
                        _load();
                      },
                ),
              ),
              const SizedBox(width: 9),
              Expanded(child: ScButton(label: 'Delete', kind: ScButtonKind.danger, onTap: () => _delete(d))),
            ]),
            const SizedBox(height: 9),
            ScButton(
              label: 'Update this contact\'s other RMA PDFs',
              icon: PhosphorIconsRegular.arrowsClockwise,
              kind: ScButtonKind.secondary,
              expand: true,
              onTap: r['contactId'] == null ? null : () => _bulkUpdatePdfs(d, r),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(4, 7, 4, 0),
              child: Text(
                'After correcting a contact\'s phone or address, this rebuilds the RMA slips of their other requests so the old PDFs show the new details. This request\'s own PDF is not changed.',
                style: TextStyle(fontSize: 11, height: 1.45, color: AppColors.textMuted(0.45)),
              ),
            ),
            const SizedBox(height: 26),
            const SectionLabel('Request details'),
            FactCard(rows: [
              FactRow(k: requester['type'] == 'dealer' ? 'Dealer' : 'Customer', v: '${requester['name'] ?? '—'}'),
              FactRow(k: 'Phone', v: '${requester['phone'] ?? '—'}'),
              FactRow(k: 'Address', v: '${requester['address'] ?? '—'}'),
              FactRow(k: 'Bill reference', v: '${r['billReferenceNo'] ?? '—'}'),
              FactRow(k: 'Logged by', v: '${r['createdBy'] ?? '—'}'),
              FactRow(k: 'Service charge', v: formatRupees(r['overallServiceCharge'] ?? 0)),
            ]),
            if (r['billImage'] != null) ...[
              const SizedBox(height: 12),
              ScButton(label: 'Bill photo', icon: PhosphorIconsRegular.imageSquare, kind: ScButtonKind.secondary, expand: true, onTap: () => openExternalUrl(context, '${r['billImage']}')),
            ],
            const SizedBox(height: 26),
            const SectionLabel('Status history'),
            RmaTimeline(
              entries: statusUpdates.map((u) => (label: labelize('${u['status'] ?? ''}'), at: formatDate(u['updatedAt']), note: '${(u['details'] as Map?)?['notes'] ?? ''}', by: '${u['updatedBy'] ?? ''}')).toList(),
              onTapEntry: (i) => _editStatusUpdate(d, Map<String, dynamic>.from(statusUpdates[i])),
            ),
            if (scUpdates.isNotEmpty) ...[
              const SizedBox(height: 22),
              const SectionLabel('Service centre updates'),
              RmaTimeline(entries: scUpdates.map((u) => (label: labelize('${u['status'] ?? ''}'), at: formatDate(u['updatedAt']), note: '${(u['details'] as Map?)?['notes'] ?? ''}', by: '${u['updatedBy'] ?? ''}')).toList()),
            ],
            if (payments.isNotEmpty) ...[
              const SizedBox(height: 22),
              const SectionLabel('Payments'),
              ...payments.map((p) => Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: FactRow(k: '${formatRupees(p['amount'])} · ${labelize('${p['paymentMode'] ?? ''}')}', v: formatDate(p['collectedAt'])),
                  )),
            ],
          ],
        ),
      ),
    );
  }

  Widget _collectibleCard(Map collectible) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Text('Collect from customer', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.6))),
            const Spacer(),
            Text(formatRupees(collectible['balanceDue'] ?? 0), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w500)),
          ]),
          const SizedBox(height: 8),
          Text(
            'Service ${formatRupees(collectible['serviceCharge'] ?? 0)} + Courier ${formatRupees(collectible['courierCharge'] ?? 0)} = Due ${formatRupees(collectible['amountDue'] ?? 0)} (Collected ${formatRupees(collectible['amountCollected'] ?? 0)})',
            style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.5)),
          ),
          ..._collectibleBreakdown(collectible),
        ],
      ),
    );
  }

  /// Per-serial courier/docket breakdown behind the courier-charge total above —
  /// same fields the website shows alongside the collectible card.
  List<Widget> _collectibleBreakdown(Map collectible) {
    final outbound = (collectible['docketOutbound'] as List? ?? []).cast<Map>().where((d) => '${d['docketNumber'] ?? ''}'.isNotEmpty || '${d['courierName'] ?? ''}'.isNotEmpty).toList();
    final returns = (collectible['returnDetails'] as List? ?? []).cast<Map>();
    if (outbound.isEmpty && returns.isEmpty) return const [];
    String serialTag(Map d) => '${d['serial'] ?? ''}'.isEmpty ? '' : ' (${d['serial']})';
    final lines = <String>[
      for (final d in outbound) 'Outbound${serialTag(d)}: ${d['courierName'] ?? '-'} / Docket ${d['docketNumber'] ?? '-'}',
      for (final d in returns)
        'Return${serialTag(d)}: courier ${formatRupees(d['inboundCourierCharge'] ?? 0)}'
            '${(d['serviceChargeOnReturn'] ?? 0) != 0 ? ' + service ${formatRupees(d['serviceChargeOnReturn'])}' : ''}'
            '${'${d['inboundDocketNumber'] ?? ''}'.isEmpty ? '' : ' / Docket ${d['inboundDocketNumber']}'}',
    ];
    return [
      const SizedBox(height: 8),
      Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
        decoration: BoxDecoration(color: AppColors.bg, borderRadius: BorderRadius.circular(AppRadius.sm)),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [for (final line in lines) Padding(padding: const EdgeInsets.only(bottom: 3), child: Text(line, style: TextStyle(fontSize: 10.5, color: AppColors.textMuted(0.55))))],
        ),
      ),
    ];
  }

  Widget _productBlock(Map p) {
    final items = (p['items'] as List? ?? []).cast<Map>();
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('${p['productName'] ?? ''} · ${p['modelNo'] ?? ''}', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500)),
          const SizedBox(height: 8),
          ...items.map((it) {
            final sn = '${it['serialNumber'] ?? ''}';
            final sel = _selected.contains(sn);
            return Padding(
              padding: const EdgeInsets.only(bottom: 7),
              child: Material(
                color: AppColors.surface,
                borderRadius: BorderRadius.circular(AppRadius.md),
                child: InkWell(
                  onTap: () => setState(() => sel ? _selected.remove(sn) : _selected.add(sn)),
                  borderRadius: BorderRadius.circular(AppRadius.md),
                  child: Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: sel ? AppColors.accent : AppColors.neutral800)),
                    child: Row(
                      children: [
                        Icon(sel ? PhosphorIconsFill.checkSquare : PhosphorIconsRegular.square, size: 17, color: sel ? AppColors.accent : AppColors.textMuted(0.4)),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(children: [
                                Text(sn, style: const TextStyle(fontSize: 12.5, fontFamily: 'Menlo', fontFamilyFallback: ['monospace'], fontWeight: FontWeight.w500)),
                                const SizedBox(width: 8),
                                ScTag.status('${it['status'] ?? ''}', small: true, rma: true),
                              ]),
                              const SizedBox(height: 5),
                              Text('${it['problemDescription'] ?? ''}', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.6))),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            );
          }),
        ],
      ),
    );
  }

  Future<void> _updateStatus(FirmData d) async {
    final selected = _selected.toList();
    if (selected.isEmpty) return;
    if (selected.length == 1) {
      final result = await showStatusUpdateSheet(context, serialNumbers: selected, api: d.session.api, stockEnabled: d.session.moduleOn('stock'), serviceCentersEnabled: d.session.moduleOn('service-centers'));
      if (result == null) return;
      await d.send(
        'PATCH',
        '/api/employee/service-requests/${widget.id}/items/${pathSeg(selected.first)}/status',
        body: {'status': result.status, 'otp': result.otp, 'details': result.details},
        success: 'Status updated.',
        refresh: false,
      );
      if (!mounted) return;
      setState(() => _selected.clear());
      _load();
      return;
    }

    // Each item gets its own sheet — same as the website's per-item modal
    // building up its `pendingChanges` list — so a batch can set different
    // statuses (and, e.g., different replacement stock) across items instead
    // of forcing every selected item to the same status. A single OTP still
    // covers the whole batch: the backend keys it to the request, not the
    // item, and only actually checks it against whichever items end up
    // terminal (batchUpdateServiceRequestItemStatus).
    final updates = <Map<String, dynamic>>[];
    var otp = '';
    for (var i = 0; i < selected.length; i++) {
      final sn = selected[i];
      if (!mounted) return;
      final result = await showStatusUpdateSheet(
        context,
        serialNumbers: [sn],
        api: d.session.api,
        stockEnabled: d.session.moduleOn('stock'),
        serviceCentersEnabled: d.session.moduleOn('service-centers'),
        subtitle: 'Item ${i + 1} of ${selected.length} · $sn',
      );
      if (result == null) {
        d.session.showToast('Batch update cancelled — no changes were saved.');
        return;
      }
      if (result.otp.isNotEmpty) otp = result.otp;
      updates.add({'serialNumber': sn, 'newStatus': result.status, 'details': result.details});
    }
    await d.send(
      'PUT',
      '/api/employee/service-requests/${widget.id}/batch-status-update',
      body: {'updates': updates, 'otp': otp},
      success: 'Status updated.',
      refresh: false,
    );
    if (!mounted) return;
    setState(() => _selected.clear());
    _load();
  }

  Future<void> _sendOtp(FirmData d) async {
    await d.send('POST', '/api/employee/service-requests/${widget.id}/send-otp', body: {'serialNumbers': _selected.toList()}, success: 'OTP sent.', refresh: false);
  }

  Future<void> _resendNotification(FirmData d, {String? targetStatus}) async {
    await d.send('POST', '/api/employee/service-requests/${widget.id}/resend-notification', body: {'targetStatus': ?targetStatus}, success: 'Notification resent.', refresh: false);
  }

  /// Offers every status this RMA has actually reached — same
  /// reachedStatuses gate the website uses in its resend dropdown.
  Future<void> _resendForPastStatus(FirmData d, List<Map> statusUpdates) async {
    final reached = <String>{for (final u in statusUpdates) '${u['status'] ?? ''}'}..remove('');
    final ordered = kServiceStatuses.where(reached.contains).toList();
    final choice = await showDialog<String>(
      context: context,
      builder: (context) => SimpleDialog(
        backgroundColor: AppColors.surface,
        title: const Text('Resend notification for'),
        children: [
          SimpleDialogOption(onPressed: () => Navigator.of(context).pop(''), child: const Text('Latest status update')),
          if (ordered.isNotEmpty) const Padding(padding: EdgeInsets.symmetric(horizontal: 16, vertical: 4), child: Divider(height: 1)),
          for (final s in ordered) SimpleDialogOption(onPressed: () => Navigator.of(context).pop(s), child: Text(labelize(s))),
        ],
      ),
    );
    if (choice == null || !mounted) return;
    await _resendNotification(d, targetStatus: choice.isEmpty ? null : choice);
  }

  Future<void> _export(FirmData d, Map<String, dynamic> r) async {
    try {
      await exportRmaToXlsx(r);
    } catch (e) {
      d.session.showToast(friendlyError(e), error: true);
    }
  }

  /// Regenerates RMA-slip/delivery-challan PDFs for every other request
  /// belonging to the same contact — used after a contact's details
  /// change (e.g. a corrected phone number should appear on old slips too).
  /// The server's own answer says how many requests were done.
  Future<void> _bulkUpdatePdfs(FirmData d, Map<String, dynamic> r) async {
    final name = '${(r['requesterInfo'] as Map?)?['name'] ?? 'this contact'}';
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        backgroundColor: AppColors.surface,
        title: const Text('Update their other PDFs?'),
        content: Text('The RMA slips (and delivery challans) of $name\'s other requests will be rebuilt with their current details. This request is left as it is.'),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('Cancel')),
          TextButton(onPressed: () => Navigator.of(context).pop(true), child: const Text('Update')),
        ],
      ),
    );
    if (ok != true) return;
    try {
      final res = await d.session.api.request('POST', '/api/employee/service-requests/bulk-update-pdfs', body: {'contactId': r['contactId'], 'currentServiceId': widget.id});
      final message = res.data is Map ? (res.data as Map)['message'] : null;
      d.session.showToast('${message ?? 'PDFs refreshed for this contact.'}');
    } catch (e) {
      d.session.showToast(friendlyError(e), error: true);
    }
  }

  /// Corrects the status-specific `details` on a past status-update log
  /// entry — an audit fix, not a new status change. Mirrors the website's
  /// `EditStatusUpdateModal` (see `PUT .../status/{statusUpdateId}` in
  /// API_REFERENCE.md).
  Future<void> _editStatusUpdate(FirmData d, Map<String, dynamic> update) async {
    final ok = await showEditStatusUpdateSheet(context, d: d, serviceId: widget.id, update: update);
    if (ok) _load();
  }

  Future<void> _delete(FirmData d) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        backgroundColor: AppColors.surface,
        title: const Text('Delete this request?'),
        content: const Text('This moves it to the deletion log. This cannot be undone from the app.'),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('Cancel')),
          TextButton(onPressed: () => Navigator.of(context).pop(true), child: const Text('Delete')),
        ],
      ),
    );
    if (ok != true) return;
    final success = await d.send('DELETE', '/api/firm-admin/service-requests/${widget.id}', success: 'Request deleted.');
    if (success && mounted) Navigator.of(context).pop();
  }

  /// The PDFs this request has: the RMA slip and, once something has been closed, the delivery challan.
  List<({String label, String title, String url})> _documentLinks(Map<String, dynamic> r) => [
        (label: 'View RMA slip', title: 'RMA slip', url: '${r['rmaSlipUrl'] ?? ''}'),
        (label: 'View delivery challan', title: 'Delivery challan', url: '${r['finalChallanUrl'] ?? ''}'),
      ].where((l) => l.url.isNotEmpty && l.url != 'null').toList();

  /// PDF buttons in the page itself (the header icon is easy to miss).
  Widget _documentButtons(Map<String, dynamic> r) {
    final links = _documentLinks(r);
    if (links.isEmpty) return const SizedBox.shrink();
    return Row(
      children: [
        for (var i = 0; i < links.length; i++) ...[
          if (i > 0) const SizedBox(width: 9),
          Expanded(child: ScButton(label: links[i].label, icon: PhosphorIconsRegular.filePdf, kind: ScButtonKind.secondary, expand: true, onTap: () => openDocument(context, links[i].url, title: links[i].title))),
        ],
      ],
    );
  }

  void _documents(Map<String, dynamic> r) {
    final links = _documentLinks(r);
    showScSheet(
      context,
      title: 'Documents',
      child: Column(
        children: [
          if (links.isEmpty) const InfoBanner(icon: PhosphorIconsRegular.filePdf, text: 'No PDF has been made for this request yet.'),
          for (final l in links) ...[
            ScButton(
              label: l.label,
              icon: PhosphorIconsRegular.filePdf,
              kind: l == links.first ? ScButtonKind.primary : ScButtonKind.secondary,
              expand: true,
              onTap: () {
                Navigator.of(context).pop();
                openDocument(context, l.url, title: l.title);
              },
            ),
            const SizedBox(height: 9),
          ],
        ],
      ),
    );
  }

  void _recordPayment(FirmData d) {
    final amount = TextEditingController();
    final reference = TextEditingController();
    String mode = 'cash';
    showScSheet(
      context,
      title: 'Record payment',
      child: StatefulBuilder(builder: (context, setState) {
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ScField(label: 'Amount (₹)', controller: amount),
            const SizedBox(height: 12),
            const SectionLabel('Mode', padding: EdgeInsets.only(bottom: 6)),
            Wrap(
              spacing: 8,
              children: ['cash', 'upi', 'card', 'bank_transfer', 'cheque', 'other'].map((m) {
                final sel = m == mode;
                return Material(
                  color: Colors.transparent,
                  child: InkWell(
                    onTap: () => setState(() => mode = m),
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
            ScField(label: 'Reference (optional)', controller: reference),
            const SizedBox(height: 16),
            ScButton(
              label: 'Record',
              expand: true,
              onTap: () async {
                final amt = num.tryParse(amount.text.trim());
                if (amt == null || amt <= 0) {
                  d.session.showToast('Enter a valid amount.', error: true);
                  return;
                }
                Navigator.of(context).pop();
                await d.send('POST', '/api/employee/service-requests/${widget.id}/payment', body: {'amount': amt, 'paymentMode': mode, 'paymentReference': reference.text.trim()}, success: 'Payment recorded.', refresh: false);
                _load();
              },
            ),
          ],
        );
      }),
    );
  }
}

