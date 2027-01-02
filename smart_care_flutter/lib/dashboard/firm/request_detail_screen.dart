import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/api_client.dart' show ApiException, pathSeg;
import '../../core/helpers.dart';
import '../../core/rma_export.dart';
import '../../core/status_forms.dart' show rupees;
import '../../core/status_rules.dart';
import '../../core/whatsapp.dart';
import '../shared/whatsapp_sheet.dart';
import '../../sheets/edit_status_update_sheet.dart';
import '../../sheets/status_form_fields.dart' show FormHint, FormTextField;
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

  /// Status changes that are filled in and not saved yet, one per unit.
  List<PendingChange> _pending = [];
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  /// [quiet] keeps the page on screen while it is loaded again.
  Future<void> _load({bool quiet = false}) async {
    if (!quiet) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }
    final api = context.read<FirmData>().session.api;
    try {
      final res = await api.request('GET', '/api/employee/service-requests/${widget.id}');
      if (!mounted) return;
      _show(Map<String, dynamic>.from(res.data as Map));
    } catch (e) {
      if (!mounted) return;
      if (quiet) {
        context.read<FirmData>().session.showToast(friendlyError(e), error: true);
      } else {
        setState(() => _error = friendlyError(e));
      }
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  /// Shows a freshly loaded request. A waiting change its unit can no longer get is dropped.
  void _show(Map<String, dynamic> fresh) {
    setState(() {
      _r = fresh;
      _pending = [
        for (final p in _pending)
          if (_unitsOf(fresh).any((it) => serialOf(it['serialNumber']) == p.serialNumber && nextStatusesFor(it['status'], onChallan: it['onChallan']).contains(p.newStatus))) p,
      ];
    });
  }

  static Iterable<Map> _unitsOf(Map r) => (r['servicedProducts'] as List? ?? const []).whereType<Map>().expand((p) => (p['items'] as List? ?? const []).whereType<Map>());

  /// A server from before the new status forms saves a change it is only asked to check, and does not bill the
  /// charges these forms send. It is told apart by this figure, which it does not know.
  bool _serverKnowsForms(Map r) => (r['collectible'] as Map?)?['companyBorne'] != null;
  static const _oldServerText = 'The server of this app has to be updated before a status can be changed or corrected here. Use the website until then.';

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

    final current = _serverKnowsForms(r);
    final screen = Scaffold(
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
        onRefresh: () => _load(quiet: true),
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
            if (!current) ...[const InfoBanner(icon: PhosphorIconsRegular.warningCircle, text: _oldServerText, color: AppColors.warning), const SizedBox(height: 10)],
            ...products.map((p) => _productBlock(d, p, statusUpdates, canChange: current)),
            const SizedBox(height: 8),
            Row(children: [
              Expanded(
                child: ScButton(
                  label: 'Edit',
                  kind: ScButtonKind.secondary,
                  onTap: r['digitalApproval'] != null ? null : () async {
                        final firmData = context.read<FirmData>();
                        await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChangeNotifierProvider.value(value: firmData, child: RequestWizardScreen(initial: r))));
                        if (mounted) _load(quiet: true);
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
              entries: rmaTimelineEntries(statusUpdates, onEdit: (u) => current && !_saving && canEditEntry(u, d.session.user?.role) ? () => _editEntry(d, u) : null),
              onOpenLink: (url) => openDocument(context, url),
            ),
            if (scUpdates.isNotEmpty) ...[
              const SizedBox(height: 22),
              const SectionLabel('Service centre updates'),
              RmaTimeline(entries: rmaTimelineEntries(scUpdates), onOpenLink: (url) => openDocument(context, url)),
            ],
            if (payments.isNotEmpty) ...[
              const SizedBox(height: 22),
              const SectionLabel('Payments'),
              ...payments.map((p) => Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: FactRow(k: '${formatRupees(p['amount'])} · ${labelize('${p['paymentMode'] ?? ''}')}', v: paymentTakenText(p)),
                  )),
            ],
          ],
        ),
      ),
      bottomNavigationBar: _pending.isEmpty ? null : _pendingBar(d),
    );
    // Going back with changes that are not saved asks first.
    return PopScope(
      canPop: _pending.isEmpty,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop || _saving) return;
        final leave = await _confirm('Leave without saving?', '${_pendingCount()} not saved yet and will be lost.', 'Leave', cancel: 'Stay');
        if (!leave || !mounted) return;
        setState(() => _pending = []);
        // The page may be left only once it was drawn again without the waiting changes.
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted) Navigator.of(context).pop();
        });
      },
      child: screen,
    );
  }

  String _pendingCount() => _pending.length == 1 ? '1 status change is' : '${_pending.length} status changes are';

  Widget _pendingBar(FirmData d) {
    return Material(
      color: AppColors.surface,
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(18, 10, 18, 10),
          child: Row(children: [
            Expanded(child: Text('${_pendingCount()} not saved yet', style: const TextStyle(fontSize: 12.5))),
            const SizedBox(width: 10),
            // A button takes all the height it is offered, and this bar is offered the whole screen.
            SizedBox(height: 46, child: ScButton(label: _saving ? 'Saving…' : 'Save', onTap: _saving ? null : () => _savePending(d))),
          ]),
        ),
      ),
    );
  }

  Future<bool> _confirm(String title, String text, String action, {String cancel = 'Cancel'}) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        backgroundColor: AppColors.surface,
        title: Text(title),
        content: Text(text),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(false), child: Text(cancel)),
          TextButton(onPressed: () => Navigator.of(context).pop(true), child: Text(action)),
        ],
      ),
    );
    return ok == true;
  }

  Widget _collectibleCard(Map collectible) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Expanded(child: Text('Collect from customer', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.6)))),
            const SizedBox(width: 10),
            Text(formatRupees(collectible['balanceDue'] ?? 0), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w500)),
          ]),
          const SizedBox(height: 8),
          Text(
            'Service ${formatRupees(collectible['serviceCharge'] ?? 0)} + Courier ${formatRupees(collectible['courierCharge'] ?? 0)} = Due ${formatRupees(collectible['amountDue'] ?? 0)} (Collected ${formatRupees(collectible['amountCollected'] ?? 0)})',
            style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.5)),
          ),
          if (parseAmount(collectible['companyBorne']) > 0)
            Padding(padding: const EdgeInsets.only(top: 4), child: Text('Borne by company ${rupees(parseAmount(collectible['companyBorne']))}', style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.5)))),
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

  Widget _productBlock(FirmData d, Map p, List<Map> statusUpdates, {required bool canChange}) {
    final items = (p['items'] as List? ?? []).cast<Map>();
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('${p['productName'] ?? ''} · ${p['modelNo'] ?? ''}', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w500)),
          const SizedBox(height: 8),
          for (final it in items) _unitCard(d, it, statusUpdates, canChange: canChange),
        ],
      ),
    );
  }

  Widget _unitCard(FirmData d, Map it, List<Map> statusUpdates, {required bool canChange}) {
    final sn = serialOf(it['serialNumber']);
    final role = d.session.user?.role;
    final waiting = _pending.where((p) => p.serialNumber == sn).firstOrNull;
    final isFinal = isFinalStatus(it['status']);
    final canPick = canChange && sn.isNotEmpty && nextStatusesFor(it['status'], onChallan: it['onChallan']).isNotEmpty;
    final canUndo = canChange && waiting == null && canUndoUnit(it, role);
    final repair = canChange ? currentRepairEntry(it, statusUpdates, role) : null;
    final note = challanNote(it);
    final charge = parseAmount(it['serviceCharge']);
    final palette = statusPalette('${it['status'] ?? ''}', rma: true);

    return Container(
      margin: const EdgeInsets.only(bottom: 7),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: waiting != null ? AppColors.accent : AppColors.neutral800)),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(children: [
            Flexible(child: Text(sn, style: const TextStyle(fontSize: 12.5, fontFamily: 'Menlo', fontFamilyFallback: ['monospace'], fontWeight: FontWeight.w500))),
            const SizedBox(width: 8),
            // The name the forms and the history use, in the status's own colours.
            ScTag(rmaStatusName(it['status']), small: true, bg: palette.bg, fg: palette.fg),
          ]),
          const SizedBox(height: 5),
          Text('${it['problemDescription'] ?? ''}', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.6))),
          const SizedBox(height: 7),
          Wrap(spacing: 6, runSpacing: 6, children: [
            ScTag(isFlagSet(it['inWarranty']) ? 'In warranty' : 'Out of warranty', small: true, bg: AppColors.neutral800, fg: AppColors.textMuted(0.75)),
            if (isFlagSet(it['waterDamage'])) ScTag('Water damage', small: true, bg: AppColors.warning.withValues(alpha: 0.16), fg: AppColors.warning),
            if (isFlagSet(it['physicalDamage'])) ScTag('Physical damage', small: true, bg: AppColors.warning.withValues(alpha: 0.16), fg: AppColors.warning),
          ]),
          if (charge > 0) Padding(padding: const EdgeInsets.only(top: 7), child: FormHint('Estimate at intake: ${rupees(charge)}')),
          if (note != null) Padding(padding: const EdgeInsets.only(top: 7), child: FormHint(note, warning: true)),
          if (waiting != null)
            Padding(
              padding: const EdgeInsets.only(top: 9),
              child: Row(children: [
                Expanded(child: Text('New status: ${rmaStatusName(waiting.newStatus)}, not saved yet', style: const TextStyle(fontSize: 12, color: AppColors.accent))),
                TextButton(onPressed: _saving ? null : () => setState(() => _pending = [..._pending]..remove(waiting)), child: const Text('Remove', style: TextStyle(fontSize: 12))),
              ]),
            ),
          if (canPick || repair != null || canUndo) ...[
            const SizedBox(height: 10),
            Wrap(spacing: 8, runSpacing: 8, children: [
              if (canPick) ScButton(label: waiting == null ? 'Update status' : 'Change', icon: PhosphorIconsRegular.arrowsClockwise, dense: true, onTap: _saving ? null : () => _pickStatus(d, it)),
              if (repair != null) ScButton(label: 'Update repair', icon: PhosphorIconsRegular.wrench, kind: ScButtonKind.secondary, dense: true, onTap: _saving ? null : () => _editEntry(d, repair)),
              if (canUndo) ScButton(label: isFinal ? 'Reopen' : 'Undo last status', icon: PhosphorIconsRegular.arrowCounterClockwise, kind: ScButtonKind.secondary, dense: true, onTap: _saving ? null : () => _undo(d, it)),
            ]),
          ],
        ],
      ),
    );
  }

  /// Fills in the new status of one unit. It waits with the other units' changes until Save.
  Future<void> _pickStatus(FirmData d, Map it) async {
    final sn = serialOf(it['serialNumber']);
    final waiting = _pending.where((p) => p.serialNumber == sn).firstOrNull;
    if (waiting != null && !await _confirm('Fill it in again?', 'The change to ${rmaStatusName(waiting.newStatus)} is kept until you finish the new one.', 'Continue')) return;
    if (!mounted) return;
    final change = await showStatusUpdateSheet(context, d: d, service: _r!, item: it, waiting: _pending, onServiceChanged: (fresh, {required saved}) {
      _show(fresh);
      if (saved) _warnWaitingClose(d, sn);
    });
    if (change == null || !mounted) return;
    setState(() => _pending = [for (final p in _pending) if (p.serialNumber != sn) p, change]);
    // One unit, nothing else waiting: no second tap needed.
    if (_pending.length == 1 && _unitsOf(_r!).length == 1) await _savePending(d);
  }

  /// Check, then the customer's OTP when a unit leaves the job, then save. The check comes first so that no OTP is
  /// sent for a change that would be refused.
  Future<void> _savePending(FirmData d) async {
    if (_saving || _pending.isEmpty) return;
    final changes = [..._pending];
    final path = '/api/employee/service-requests/${widget.id}/batch-status-update';
    final updates = [for (final c in changes) c.toJson()];
    setState(() => _saving = true);
    var saved = false;
    try {
      final check = await d.session.api.request('PUT', path, body: {'updates': updates, 'checkOnly': true});
      if (!mounted) return;
      final finals = [for (final c in changes) if (isFinalStatus(c.newStatus)) c.serialNumber]..sort();
      if (finals.isEmpty && (check.data as Map?)?['needsOtp'] != true) {
        await d.session.api.request('PUT', path, body: {'updates': updates});
        saved = true;
      } else {
        await d.session.api.request('POST', '/api/employee/service-requests/${widget.id}/send-otp', body: {'serialNumbers': finals});
        if (!mounted) return;
        saved = await showScSheet<bool>(
              context,
              title: 'Customer OTP',
              subtitle: finals.join(', '),
              enableDrag: false,
              child: _OtpEntry(
                onVerify: (otp) => d.session.api.request('PUT', path, body: {'updates': updates, 'otp': otp}),
                onSendAgain: () => d.session.api.request('POST', '/api/employee/service-requests/${widget.id}/send-otp', body: {'serialNumbers': finals}),
              ),
            ) ==
            true;
      }
      if (saved) {
        d.session.showToast(changes.length == 1 ? 'Status updated.' : 'All status changes are saved.');
        if (mounted) setState(() => _pending = []);
      }
    } catch (e) {
      d.session.showToast(friendlyError(e), error: true);
    } finally {
      if (mounted) {
        setState(() => _saving = false);
        // Also after a failure: another person may have moved the unit, or a save may have arrived after all.
        await _load(quiet: true);
      }
    }
  }

  Future<void> _undo(FirmData d, Map it) async {
    final sn = serialOf(it['serialNumber']);
    final reopen = isFinalStatus(it['status']);
    final now = rmaStatusName(it['status']);
    var asked = false;
    final done = await showScSheet<bool>(
      context,
      title: reopen ? 'Reopen' : 'Undo last status',
      subtitle: sn,
      enableDrag: false,
      child: _UndoForm(
        text: '${reopen ? 'Reopen $sn?' : 'Undo the last status of $sn?'} It is $now now and goes back to the status it had before.',
        action: reopen ? 'Reopen' : 'Undo last status',
        onConfirm: (reason) async {
          asked = true;
          final res = await d.session.api.request('POST', '/api/employee/service-requests/${widget.id}/items/${pathSeg(sn)}/undo-status', body: {'reason': reason, 'expectedStatus': it['status']});
          d.session.showToast('${(res.data is Map ? (res.data as Map)['message'] : null) ?? (reopen ? 'Unit reopened.' : 'Status undone.')}');
        },
        onUnclear: (message) => d.session.showToast(message, error: true),
      ),
    );
    // Also when it was closed after a refusal: the page may be out of date.
    if ((asked || done != null) && mounted) await _load(quiet: true);
  }

  Future<void> _resendNotification(FirmData d, {String? targetStatus}) async {
    await d.send('POST', '/api/employee/service-requests/${widget.id}/resend-notification', body: {'targetStatus': ?targetStatus}, success: 'Notification resent.', refresh: false);
  }

  /// Offers every status this RMA has actually reached — same
  /// reachedStatuses gate the website uses in its resend dropdown.
  Future<void> _resendForPastStatus(FirmData d, List<Map> statusUpdates) async {
    final reached = reachedLiveStatuses(statusUpdates);
    final ordered = kServiceStatuses.where(reached.contains).toList();
    final choice = await showDialog<String>(
      context: context,
      builder: (context) => SimpleDialog(
        backgroundColor: AppColors.surface,
        title: const Text('Resend notification for'),
        children: [
          SimpleDialogOption(onPressed: () => Navigator.of(context).pop(''), child: const Text('Latest status update')),
          if (ordered.isNotEmpty) const Padding(padding: EdgeInsets.symmetric(horizontal: 16, vertical: 4), child: Divider(height: 1)),
          for (final s in ordered) SimpleDialogOption(onPressed: () => Navigator.of(context).pop(s), child: Text(rmaStatusName(s))),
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

  /// Corrects the details of a past status: an audit fix, not a new status.
  Future<void> _editEntry(FirmData d, Map update) async {
    final edit = await showEditStatusUpdateSheet(context, d: d, serviceId: widget.id, updateId: '${update['id']}');
    if (!edit.sent || !mounted) return;
    final details = update['details'];
    if (edit.saved) _warnWaitingClose(d, serialOf(details is Map ? details['item'] : null));
    await _load(quiet: true);
  }

  /// Said after an entry of a unit was corrected while its final status still waits to be saved.
  void _warnWaitingClose(FirmData d, String sn) {
    final waiting = _pending.where((p) => sn.isNotEmpty && p.serialNumber == sn && isFinalStatus(p.newStatus)).firstOrNull;
    if (waiting != null) {
      // What was collected was typed in that form before this correction.
      d.session.showToast('The entry is saved. $sn is still waiting to be saved as ${rmaStatusName(waiting.newStatus)}. If its charges changed, remove that change and fill it in again.');
    }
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


/// The customer's code. It stays open on a wrong code, so the change does not have to be filled in again.
class _OtpEntry extends StatefulWidget {
  const _OtpEntry({required this.onVerify, required this.onSendAgain});
  final Future<void> Function(String otp) onVerify;
  final Future<void> Function() onSendAgain;

  @override
  State<_OtpEntry> createState() => _OtpEntryState();
}

class _OtpEntryState extends State<_OtpEntry> {
  String _otp = '';
  String? _error;
  String? _info;
  bool _busy = false;

  Future<void> _run(Future<void> Function() action, {required VoidCallback onDone}) async {
    setState(() {
      _busy = true;
      _error = null;
      _info = null;
    });
    try {
      await action();
      if (mounted) onDone();
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: !_busy,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const FormHint('An OTP was sent to the customer. Type the 6-digit code to save the change.'),
          const SizedBox(height: 12),
          FormTextField(label: 'OTP', value: _otp, number: true, onChanged: (v) => setState(() => _otp = v)),
          const SizedBox(height: 14),
          if (_error != null) ...[Text(_error!, style: const TextStyle(fontSize: 12.5, color: AppColors.dangerText)), const SizedBox(height: 10)],
          if (_info != null) ...[FormHint(_info!), const SizedBox(height: 10)],
          ScButton(
            label: _busy ? 'Please wait…' : 'Verify and save',
            expand: true,
            onTap: _busy || _otp.trim().length < 6 ? null : () => _run(() => widget.onVerify(_otp.trim()), onDone: () => Navigator.of(context).pop(true)),
          ),
          const SizedBox(height: 9),
          ScButton(label: 'Send the OTP again', kind: ScButtonKind.ghost, expand: true, onTap: _busy ? null : () => _run(widget.onSendAgain, onDone: () => setState(() => _info = 'A new OTP was sent. Only the newest code works.'))),
        ],
      ),
    );
  }
}

/// The reason for an Undo or a Reopen. Pops true when it was done, and false when it is not certain whether it was done
/// or the page is out of date: the page is then read again before anything else is undone.
class _UndoForm extends StatefulWidget {
  const _UndoForm({required this.text, required this.action, required this.onConfirm, required this.onUnclear});
  final String text;
  final String action;
  final Future<void> Function(String reason) onConfirm;
  final ValueChanged<String> onUnclear;

  @override
  State<_UndoForm> createState() => _UndoFormState();
}

class _UndoFormState extends State<_UndoForm> {
  String _reason = '';
  String? _error;
  bool _busy = false;

  /// The unit is no longer as the page shows it. The form can only be closed.
  bool _stale = false;

  Future<void> _confirm() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.onConfirm(_reason.trim());
      if (mounted) Navigator.of(context).pop(true);
    } catch (e) {
      if (!mounted) return;
      // A plain refusal (a wrong role, a missing reason) leaves the form open.
      if (e is! ApiException || e.statusCode >= 500) {
        widget.onUnclear(friendlyError(e));
        Navigator.of(context).pop(false);
      } else {
        setState(() {
          _busy = false;
          _stale = e.statusCode == 409;
          _error = friendlyError(e);
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final tooLong = _reason.trim().length > 500;
    return PopScope(
      canPop: !_busy,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(widget.text, style: const TextStyle(fontSize: 13, height: 1.45)),
          const SizedBox(height: 12),
          FormTextField(label: 'Reason *', value: _reason, hint: 'Why is this being taken back?', maxLines: 2, onChanged: (v) => setState(() => _reason = v)),
          const SizedBox(height: 14),
          if (tooLong) ...[const Text('Keep the reason under 500 characters.', style: TextStyle(fontSize: 12.5, color: AppColors.dangerText)), const SizedBox(height: 10)],
          if (_error != null) ...[Text(_error!, style: const TextStyle(fontSize: 12.5, color: AppColors.dangerText)), const SizedBox(height: 10)],
          ScButton(label: _busy ? 'Please wait…' : widget.action, kind: ScButtonKind.danger, expand: true, onTap: _busy || _stale || _reason.trim().isEmpty || tooLong ? null : _confirm),
        ],
      ),
    );
  }
}
