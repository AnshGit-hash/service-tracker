import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../../core/serial_anchor.dart';
import '../../core/helpers.dart';
import '../../core/offline_queue.dart';
import '../../core/onsite_branch.dart';
import '../../core/onsite_doa.dart';
import '../../core/onsite_parts.dart';
import '../../core/onsite_photos.dart';
import '../../core/onsite_ticket.dart';
import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/dynamic_form_sheet.dart';
import '../../widgets/photo_strip.dart';
import '../../widgets/sheet_scaffold.dart';
import 'onsite_check_in_screen.dart';
import 'onsite_close_screen.dart';
import 'onsite_doa_card.dart';
import 'onsite_doa_request_screen.dart';
import 'onsite_part_request_screen.dart';
import 'onsite_parts_cards.dart';
import 'onsite_ticket_form_screen.dart';
import 'onsite_warranty_screen.dart';
import '../../widgets/pdf_viewer_screen.dart';

/// On-site job detail — self-contained (talks to `AppSession` directly,
/// not the firm-wide `FirmData` cache) so it's reusable from both the
/// engineer's job list and the firmAdmin/employee On-Site tab. There's no
/// single-record GET for on-site requests, so the caller passes the record
/// it already has; after a successful mutation this screen pops with
/// `true` so the caller knows to refetch its list.
const _flowLabels = ['Assigned', 'In progress', 'Closed'];
const _flowIcons = [
  PhosphorIconsRegular.clipboardText,
  PhosphorIconsRegular.wrench,
  PhosphorIconsRegular.checkCircle,
];

/// Where a job sits on the assigned → in progress → closed track. Work starts
/// with the engineer's check-in photos. `on_hold` is a pause inside "in
/// progress", and so is `doa` (waiting for a replacement unit); tickets marked
/// "en route" before that step was removed still sit at "assigned". Unassigned
/// and cancelled jobs aren't on the track, so they get no stepper.
int? _flowIndex(String status) {
  switch (status) {
    case 'assigned':
    case 'engineer_en_route':
      return 0;
    case 'work_in_progress':
    case 'on_hold':
    case 'awaiting_part':
    case 'doa':
      return 1;
    case 'closed':
      return 2;
  }
  return null;
}

class OnsiteDetailScreen extends StatelessWidget {
  const OnsiteDetailScreen({super.key, required this.job, this.engineers = const [], this.centers = const []});
  final Map<String, dynamic> job;
  final List<Map<String, dynamic>> engineers;

  /// The firm's active on-site service centers (as `GET /api/on-site/branches/options` lists them). Only the
  /// firm's own office can send a ticket to one; empty hides that action when the firm has none.
  final List<Map<String, dynamic>> centers;

  @override
  Widget build(BuildContext context) {
    final session = context.watch<AppSession>();
    final r = job;
    // Steps taken offline count immediately: show where the job will be once they sync.
    final queue = context.watch<OfflineQueue>();
    final status = queue.effectiveStatus(recordId(r), '${r['status'] ?? 'open'}');
    final customer = (r['customerDetails'] as Map?) ?? {};
    final product = (r['productDetails'] as Map?) ?? {};
    final isEngineer = session.user?.role == 'engineer';
    final isFirmStaff = session.user?.role == 'firmAdmin' || session.user?.role == 'employee';
    final centerName = centerNameOf(r);
    final fulfilledBy = fulfilledByTextOf(r);

    final canEdit = !isEngineer && status != 'closed' && status != 'cancelled';

    return Scaffold(
      appBar: AppHeader(
        title: '${r['ticketId'] ?? ''}',
        subtitle: '${customer['name'] ?? ''}',
        actions: [
          if (!isEngineer) ScIconButton(icon: PhosphorIconsRegular.shareNetwork, onTap: () => _resendNotification(context, session, r)),
          if (canEdit) ScIconButton(icon: PhosphorIconsRegular.notePencil, onTap: () => _edit(context, session, r)),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
        children: [
          Wrap(spacing: 8, runSpacing: 6, children: [
            ScTag.status(status),
            if (isUrgentTicket(r)) const ScTag('Urgent', bg: AppColors.dangerBg, fg: AppColors.dangerFg),
            if (centerName != null) ScTag(centerName, bg: AppColors.neutral800, fg: AppColors.neutral100),
          ]),
          if (_flowIndex(status) != null) ...[
            const SizedBox(height: 14),
            Container(
              padding: const EdgeInsets.fromLTRB(14, 16, 14, 14),
              decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(10), border: Border.all(color: AppColors.neutral800)),
              child: FlowStepper(labels: _flowLabels, icons: _flowIcons, currentIndex: _flowIndex(status)!),
            ),
          ],
          if (status == 'on_hold' && _holdReasonOf(r).isNotEmpty) ...[
            const SizedBox(height: 14),
            InfoBanner(icon: PhosphorIconsRegular.clockCountdown, text: 'On hold: ${_holdReasonOf(r)}'),
          ],
          const SizedBox(height: 16),
          Container(
            padding: const EdgeInsets.all(13),
            decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
            child: Text('${r['problemDescription'] ?? product['problemDescription'] ?? ''}', style: const TextStyle(fontSize: 13, height: 1.5)),
          ),
          if (r['warrantyCarryOver'] is Map) ...[
            const SizedBox(height: 10),
            InfoBanner(icon: PhosphorIconsRegular.shieldCheck, text: _carryOverText(Map<String, dynamic>.from(r['warrantyCarryOver'] as Map))),
          ],
          const SizedBox(height: 20),
          if (status != 'cancelled' && status != 'closed') ..._actions(context, session, r, status, isEngineer),
          if (activeDoaOf(r) != null) OnsiteDoaCard(job: r, isEngineer: isEngineer, onChanged: () => Navigator.of(context).pop(true)),
          ..._visitPhotos(r),
          OnsiteWarrantyCard(job: r, canOverride: isFirmStaff && status != 'closed' && status != 'cancelled', onChanged: () => Navigator.of(context).pop(true)),
          OnsitePartsCard(job: r, isEngineer: isEngineer, onChanged: () => Navigator.of(context).pop(true)),
          if (activeDoaOf(r) == null) OnsiteDoaCard(job: r, isEngineer: isEngineer, onChanged: () => Navigator.of(context).pop(true)),
          OnsiteBillingCard(job: r),
          const SizedBox(height: 24),
          const SectionLabel('Ticket details'),
          FactCard(rows: [
            FactRow(k: 'Customer', v: '${customer['name'] ?? '—'}'),
            FactRow(k: 'Phone', v: '${customer['phone'] ?? '—'}'),
            FactRow(k: 'Address', v: '${customer['address'] ?? '—'}'),
            FactRow(k: 'Product', v: '${product['name'] ?? '—'}'),
            FactRow(k: 'Serial', v: '${product['serialNumber'] ?? '—'}'),
            FactRow(k: 'Engineer', v: '${r['assignedEngineerName'] ?? 'Unassigned'}'),
            if (centerName != null) FactRow(k: 'Service center', v: centerName),
            if (fulfilledBy != null) FactRow(k: 'Fulfilled by', v: fulfilledBy),
          ]),
          ..._visitAndSite(context, r),
        ],
      ),
    );
  }

  /// What the office logged about the visit itself: kind of visit, where exactly to go, who to ask
  /// for, and what was known about the purchase. Nothing is shown for tickets that have none of it.
  List<Widget> _visitAndSite(BuildContext context, Map<String, dynamic> r) {
    final site = (r['siteDetails'] as Map?) ?? const {};
    final billing = (r['billingDetails'] as Map?) ?? const {};
    String text(Object? v) => v == null ? '' : '$v'.trim();

    final contact = [text(site['contactName']), text(site['contactPhone'])].where((e) => e.isNotEmpty).join(' · ');
    final bought = DateTime.tryParse(text(billing['billingDate']));
    // The months come from the product list (older tickets may carry their own).
    final months = billing['warrantyMonths'] ?? r['suggestedWarrantyMonths'];
    final warranty = [
      if (bought != null) 'bought ${DateFormat('d MMM yyyy').format(DateTime.utc(bought.toUtc().year, bought.toUtc().month, bought.toUtc().day))}',
      if (months is num) '${months.toInt()} months',
    ].join(' · ');

    final rows = <FactRow>[
      if (choiceLabel(serviceTypes, r['serviceType']).isNotEmpty) FactRow(k: 'Visit', v: choiceLabel(serviceTypes, r['serviceType'])),
      if (r['priority'] == 'urgent') const FactRow(k: 'Priority', v: 'Urgent'),
      if (choiceLabel(issueCategories, r['issueCategory']).isNotEmpty) FactRow(k: 'Issue type', v: choiceLabel(issueCategories, r['issueCategory'])),
      if (text(site['landmark']).isNotEmpty) FactRow(k: 'Landmark', v: text(site['landmark'])),
      if (contact.isNotEmpty) FactRow(k: 'Ask for', v: contact),
      if (choiceLabel(timeSlots, site['preferredTimeSlot']).isNotEmpty && site['preferredTimeSlot'] != 'anytime') FactRow(k: 'Time slot', v: choiceLabel(timeSlots, site['preferredTimeSlot'])),
      if (warranty.isNotEmpty) FactRow(k: 'Warranty', v: warranty),
      if (purchaseSourceLabel(billing['purchaseDateSource']).isNotEmpty) FactRow(k: 'Purchase date from', v: purchaseSourceLabel(billing['purchaseDateSource'])),
      if (text(billing['billerName']).isNotEmpty) FactRow(k: 'Biller', v: text(billing['billerName'])),
    ];
    final mapLink = text(site['mapLink']);
    final invoice = text(billing['invoiceUrl']);
    final contactPhone = text(site['contactPhone']);
    if (rows.isEmpty && mapLink.isEmpty && invoice.isEmpty) return const [];

    return [
      const SizedBox(height: 22),
      const SectionLabel('Visit & site'),
      if (rows.isNotEmpty) FactCard(rows: rows),
      if (mapLink.isNotEmpty || contactPhone.isNotEmpty || invoice.isNotEmpty) ...[
        const SizedBox(height: 10),
        Wrap(
          spacing: 9,
          runSpacing: 9,
          children: [
            if (mapLink.isNotEmpty) ScButton(label: 'Open map', icon: PhosphorIconsRegular.mapPin, kind: ScButtonKind.secondary, onTap: () => openExternalUrl(context, mapLink)),
            if (contactPhone.isNotEmpty) ScButton(label: 'Call contact', icon: PhosphorIconsRegular.phone, kind: ScButtonKind.secondary, onTap: () => callNumber(context, contactPhone)),
            if (invoice.isNotEmpty) ScButton(label: 'View invoice', icon: PhosphorIconsRegular.receipt, kind: ScButtonKind.secondary, onTap: () => openDocument(context, invoice, title: 'Invoice')),
          ],
        ),
      ],
    ];
  }

  /// "Replacement unit: the warranty counts from the original purchase on 1 Mar 2026 (replaced X, issued under RMA-…)."
  static String _carryOverText(Map<String, dynamic> c) {
    final bought = DateTime.tryParse('${c['originalPurchaseDate'] ?? ''}');
    final day = bought == null ? 'the original purchase' : DateFormat('d MMM yyyy').format(DateTime.utc(bought.year, bought.month, bought.day));
    final replaced = '${c['replacedSerialNumber'] ?? ''}'.trim();
    final ref = '${c['reference'] ?? ''}'.trim();
    final details = [if (replaced.isNotEmpty) 'replaced $replaced', if (ref.isNotEmpty) 'issued under $ref'].join(', ');
    return 'Replacement unit: the warranty counts from the original purchase on $day${details.isEmpty ? '' : ' ($details)'}.';
  }

  /// Why the job is on hold (empty if none was recorded, e.g. holds from before a reason was required).
  static String _holdReasonOf(Map<String, dynamic> r) {
    final c = r['closureDetails'];
    return c is Map ? '${c['holdReason'] ?? ''}'.trim() : '';
  }

  List<Widget> _actions(BuildContext context, AppSession session, Map<String, dynamic> r, String status, bool isEngineer) {
    final actions = <Widget>[];
    if (isEngineer) {
      // Engineers are restricted to a fixed transition graph server-side —
      // see API_REFERENCE.md `POST /api/on-site/requests/{id}/status`.
      Future<void> setStatus(String next, String step) async {
        // A job can't be put on hold without saying why.
        String? holdReason;
        String? notes;
        if (next == 'on_hold') {
          holdReason = await _askHoldReason(context);
          if (holdReason == null) return;
        } else {
          // Same as the website's status modal, which always offers an optional
          // remark regardless of the target status — was only ever asked for here
          // when putting a job on hold, never on resuming it.
          final result = await showDynamicFormSheet(context, title: step, submitLabel: step, fields: const [FieldSpec('notes', 'Notes (optional)', multiline: true)]);
          if (result == null) return;
          notes = result['notes']?.trim();
        }
        final res = await session.queue.perform(
          label: 'Ticket ${r['ticketId'] ?? ''} · $step',
          method: 'POST',
          path: '/api/on-site/requests/${recordId(r)}/status',
          body: {'status': next, 'holdReason': ?holdReason, 'notes': ?notes},
          key: recordId(r),
        );
        if (res.outcome == QueueOutcome.rejected) {
          session.showToast(friendlyError(res.message ?? 'Update failed.'), error: true);
          return;
        }
        session.showToast(res.outcome == QueueOutcome.queued ? "Saved offline — it will sync when you're back online." : 'Status updated.');
        if (context.mounted) Navigator.of(context).pop(true);
      }

      switch (status) {
        case 'assigned':
        case 'engineer_en_route':
          // Starting work means checking in with photos, which needs a connection.
          actions.add(
            ScButton(
              label: 'Start work',
              icon: PhosphorIconsRegular.wrench,
              expand: true,
              onTap: () async {
                final started = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => OnsiteCheckInScreen(job: r)));
                if (started == true && context.mounted) Navigator.of(context).pop(true);
              },
            ),
          );
          actions.add(const SizedBox(height: 9));
        case 'work_in_progress':
          actions.add(ScButton(label: 'Close job', icon: PhosphorIconsRegular.password, expand: true, onTap: () => _closeJob(context, session, r)));
          actions.add(const SizedBox(height: 9));
          actions.addAll(_repairActions(context, r));
          actions.add(ScButton(label: 'Hold', icon: PhosphorIconsRegular.clockCountdown, kind: ScButtonKind.secondary, expand: true, onTap: () => setStatus('on_hold', 'Hold')));
          actions.add(const SizedBox(height: 9));
        case 'on_hold':
          actions.add(ScButton(label: 'Resume work', icon: PhosphorIconsRegular.arrowsClockwise, expand: true, onTap: () => setStatus('work_in_progress', 'Resume work')));
          actions.add(const SizedBox(height: 9));
          actions.addAll(_repairActions(context, r));
        case 'awaiting_part':
          // Everything for this state (received / withdraw) is on the part request below.
          actions.add(const InfoBanner(icon: PhosphorIconsRegular.hourglass, text: 'Waiting for the part. Work resumes when you mark it received.'));
          actions.add(const SizedBox(height: 9));
        case 'doa':
          final approved = approvedDoaOf(r);
          if (approved == null) {
            // Withdrawing is on the DOA request below.
            actions.add(const InfoBanner(icon: PhosphorIconsRegular.hourglass, text: 'Waiting for the office to approve the DOA. They will choose the new unit and tell you.'));
          } else {
            actions.add(InfoBanner(icon: PhosphorIconsRegular.package, text: 'DOA approved. Hand over ${doaReplacementLine(approved['replacement'] is Map ? Map<String, dynamic>.from(approved['replacement'] as Map) : null)}, take the faulty unit back, then close the job with the customer\'s OTP.'));
            actions.add(const SizedBox(height: 9));
            actions.add(ScButton(label: 'Hand over & close', icon: PhosphorIconsRegular.password, expand: true, onTap: () => _closeJob(context, session, r)));
          }
          actions.add(const SizedBox(height: 9));
        default:
          actions.add(ScButton(label: 'Close job', icon: PhosphorIconsRegular.password, expand: true, onTap: () => _closeJob(context, session, r)));
          actions.add(const SizedBox(height: 9));
      }
    } else {
      actions.add(ScButton(label: 'Assign an engineer', icon: PhosphorIconsRegular.engine, expand: true, onTap: () => _assign(context, session, r)));
      actions.add(const SizedBox(height: 9));
      // Only before the visit starts, and only for the firm's own office (a center can't hand its ticket back).
      final firmStaff = session.user?.role == 'firmAdmin' || session.user?.role == 'employee';
      if (firmStaff && session.moduleOn('branches') && canRouteToCenter(r) && (centers.isNotEmpty || centerNameOf(r) != null)) {
        actions.add(ScButton(
          label: centerNameOf(r) == null ? 'Send to a service center' : 'Change service center',
          icon: PhosphorIconsRegular.buildings,
          kind: ScButtonKind.secondary,
          expand: true,
          onTap: () => _routeToCenter(context, session, r),
        ));
        actions.add(const SizedBox(height: 9));
      }
      actions.add(ScButton(label: 'Update status', icon: PhosphorIconsRegular.arrowsClockwise, kind: ScButtonKind.secondary, expand: true, onTap: () => _updateStatus(context, session, r)));
      actions.add(const SizedBox(height: 9));
      // Office staff can close a job too, same as the website (firm admins can also
      // bypass the customer OTP there — see OnsiteCloseScreen). A job waiting on a part or
      // on the office's DOA decision can't be closed; an approved DOA is closed by the handover.
      if (status == 'doa') {
        final doa = activeDoaOf(r);
        actions.add(InfoBanner(
          icon: PhosphorIconsRegular.warning,
          text: doa == null || '${doa['status']}' == 'requested'
              ? 'The engineer found the unit beyond repair and asked for a DOA. Approve it and choose the new unit, or reject it, below.'
              : 'DOA approved. The engineer hands over ${doaReplacementLine(doa['replacement'] is Map ? Map<String, dynamic>.from(doa['replacement'] as Map) : null)} and closes the job.',
        ));
        actions.add(const SizedBox(height: 9));
        if (approvedDoaOf(r) != null) {
          actions.add(ScButton(label: 'Hand over & close', icon: PhosphorIconsRegular.password, kind: ScButtonKind.secondary, expand: true, onTap: () => _closeJob(context, session, r)));
          actions.add(const SizedBox(height: 9));
        }
      } else if (status != 'awaiting_part') {
        actions.add(ScButton(label: 'Close job', icon: PhosphorIconsRegular.password, kind: ScButtonKind.secondary, expand: true, onTap: () => _closeJob(context, session, r)));
        actions.add(const SizedBox(height: 9));
      }
    }
    return actions;
  }

  /// The engineer's warranty check and part request buttons.
  List<Widget> _repairActions(BuildContext context, Map<String, dynamic> r) {
    final checked = warrantyCheckedOf(r);
    final w = r['warranty'];
    final decidedByOffice = w is Map && w['override'] is Map;
    final priced = ['quoted', 'sent'].contains('${activePartOf(r)?['status']}');
    return [
      if (!decidedByOffice && !priced) ...[
        ScButton(label: checked ? 'Update warranty check' : 'Check warranty', icon: PhosphorIconsRegular.shieldCheck, kind: ScButtonKind.secondary, expand: true, onTap: () => _checkWarranty(context, r)),
        const SizedBox(height: 9),
      ],
      ScButton(label: 'Request a part', icon: PhosphorIconsRegular.package, kind: ScButtonKind.secondary, expand: true, onTap: () => _requestPart(context, r)),
      const SizedBox(height: 9),
      // A DOA hands over a unit from firm stock or a center's shelf: with neither module on there is no such action.
      if (context.read<AppSession>().moduleOn('stock') || context.read<AppSession>().moduleOn('branches')) ...[
        ScButton(label: 'Request DOA (beyond repair)', icon: PhosphorIconsRegular.warning, kind: ScButtonKind.secondary, expand: true, onTap: () => _requestDoa(context, r)),
        const SizedBox(height: 9),
      ],
    ];
  }

  Future<void> _requestDoa(BuildContext context, Map<String, dynamic> r) async {
    if (!warrantyCheckedOf(r)) {
      // Only a product in warranty is replaced, so that comes first.
      context.read<AppSession>().showToast('Check the warranty first. Then you can request a DOA.');
      await _checkWarranty(context, r);
      return;
    }
    if (effectiveWarrantyOf(r) == 'out_of_warranty') {
      context.read<AppSession>().showToast("This product is out of warranty, so it can't be replaced as a DOA. Ask the office to review the warranty decision if that is wrong.", error: true);
      return;
    }
    final requested = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => OnsiteDoaRequestScreen(job: r)));
    if (requested == true && context.mounted) Navigator.of(context).pop(true);
  }

  Future<void> _checkWarranty(BuildContext context, Map<String, dynamic> r) async {
    final saved = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => OnsiteWarrantyScreen(job: r)));
    if (saved == true && context.mounted) Navigator.of(context).pop(true);
  }

  Future<void> _requestPart(BuildContext context, Map<String, dynamic> r) async {
    if (!warrantyCheckedOf(r)) {
      // The office prices a part from the warranty, so that comes first.
      context.read<AppSession>().showToast('Check the warranty first. Then you can request the part.');
      await _checkWarranty(context, r);
      return;
    }
    final requested = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => OnsitePartRequestScreen(job: r)));
    if (requested == true && context.mounted) Navigator.of(context).pop(true);
  }

  /// What the engineer photographed on arrival, for the office and the engineer.
  List<Widget> _visitPhotos(Map<String, dynamic> r) {
    final visit = r['visit'];
    final raw = visit is Map ? (visit['photos'] as List? ?? const []) : const [];
    final photos = <({String url, String label})>[
      for (final p in raw.whereType<Map>())
        if ('${p['url'] ?? ''}'.isNotEmpty) (url: '${p['url']}', label: kVisitPhotoLabels[VisitPhotoKind.values.where((k) => k.name == p['kind']).firstOrNull] ?? 'Photo'),
    ];
    if (photos.isEmpty) return const [];
    final note = visit is Map ? '${visit['notes'] ?? ''}'.trim() : '';
    return [
      const SizedBox(height: 24),
      const SectionLabel('Visit photos'),
      PhotoStrip(photos: photos),
      if (note.isNotEmpty) ...[
        const SizedBox(height: 10),
        Text(note, style: TextStyle(fontSize: 12.5, height: 1.4, color: AppColors.textMuted(0.6))),
      ],
    ];
  }

  Future<void> _resendNotification(BuildContext context, AppSession session, Map<String, dynamic> r) async {
    await session.send('POST', '/api/on-site/requests/${recordId(r)}/resend-notification', body: {}, success: 'Notification resent.');
  }

  Future<void> _edit(BuildContext context, AppSession session, Map<String, dynamic> r) async {
    final saved = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => OnsiteTicketFormScreen(job: r, engineers: engineers)));
    if (saved == true && context.mounted) Navigator.of(context).pop(true);
  }

  /// Choose where a ticket that hasn't been visited yet goes: one of the firm's service centers, or back to the firm's own engineers.
  Future<void> _routeToCenter(BuildContext context, AppSession session, Map<String, dynamic> r) async {
    final customer = (r['customerDetails'] as Map?) ?? const {};
    final pin = '${customer['pincode'] ?? ''}'.trim();
    var options = centerOptionsFromResponse({'branches': centers});
    try {
      // Centers that serve the customer's pincode come back first.
      final res = await session.api.request('GET', '/api/on-site/branches/options${RegExp(r'^\d{6}$').hasMatch(pin) ? '?pincode=$pin' : ''}');
      final fresh = centerOptionsFromResponse(res.data);
      if (fresh.isNotEmpty) options = fresh;
    } catch (_) {
      // The list the screen was opened with is enough.
    }
    if (!context.mounted) return;
    final currentId = '${r['branchId'] ?? ''}';
    final choices = options.where((c) => c.id != currentId).toList();
    final picked = await showScSheet<String>(
      context,
      title: currentId.isEmpty ? 'Send to a service center' : 'Change service center',
      subtitle: '${r['ticketId'] ?? ''}',
      child: Column(
        children: [
          if (currentId.isNotEmpty) ...[
            MenuRow(icon: PhosphorIconsRegular.users, label: "Firm's own engineers", sub: 'Take it back from ${centerNameOf(r)}', onTap: () => Navigator.of(context).pop('firm')),
            const SizedBox(height: 8),
          ],
          if (choices.isEmpty && currentId.isEmpty) Padding(padding: const EdgeInsets.symmetric(vertical: 14), child: Text('No active service centers yet.', style: TextStyle(fontSize: 13, color: AppColors.textMuted(0.6)))),
          for (final c in choices) ...[
            MenuRow(icon: PhosphorIconsRegular.buildings, label: c.suggestedReason != null ? '★ ${c.name}' : c.name, sub: [if (c.suggestedReason != null) c.suggestedReason!, if (c.city != null) c.city!, if (c.code != null) c.code!].join(' · '), onTap: () => Navigator.of(context).pop(c.id)),
            const SizedBox(height: 8),
          ],
        ],
      ),
    );
    if (picked == null || !context.mounted) return;
    final target = picked == 'firm' ? null : choices.firstWhere((c) => c.id == picked);
    final hasEngineer = '${r['assignedEngineerId'] ?? ''}'.isNotEmpty;
    final body = await showDynamicFormSheet(
      context,
      title: target == null ? "Back to the firm's engineers" : 'Send to ${target.name}',
      subtitle: hasEngineer ? 'The engineer now on this ticket will be taken off it, and it goes back to open.' : null,
      submitLabel: 'Confirm',
      fields: const [FieldSpec('notes', 'Note (optional)', multiline: true)],
    );
    if (body == null) return;
    final ok = await session.send('POST', '/api/on-site/requests/${recordId(r)}/branch', body: {'branchId': target?.id, 'notes': body['notes']?.trim() ?? ''}, success: target == null ? 'Ticket is with the firm again.' : 'Sent to ${target.name}.');
    if (ok && context.mounted) Navigator.of(context).pop(true);
  }

  Future<void> _assign(BuildContext context, AppSession session, Map<String, dynamic> r) async {
    // Only the ticket's own team: its service center's engineers, or the firm's own when it has none.
    final teamId = '${r['branchId'] ?? ''}';
    final team = engineers.where((e) => '${e['status'] ?? 'active'}' == 'active' && '${e['branchId'] ?? ''}' == teamId).toList();
    if (team.isEmpty) {
      session.showToast(centerNameOf(r) != null ? 'No active engineers at ${centerNameOf(r)}.' : 'No engineers available.', error: true);
      return;
    }
    final engineerId = await showDialog<String>(
      context: context,
      builder: (context) => SimpleDialog(
        backgroundColor: AppColors.surface,
        title: Text(centerNameOf(r) != null ? 'Assign at ${centerNameOf(r)}' : 'Assign engineer'),
        children: team.map((e) => SimpleDialogOption(onPressed: () => Navigator.of(context).pop(recordId(e)), child: Text('${e['name']} · ${e['phone']}'))).toList(),
      ),
    );
    if (engineerId == null) return;
    if (!context.mounted) return;
    // Matches the website's Assign Engineer dialog — expectedVisitAt goes into the
    // engineer's WhatsApp message and assignmentNotes is stored on the ticket, so
    // neither can just be skipped here the way "pick an engineer" alone would.
    final details = await showDynamicFormSheet(
      context,
      title: 'Visit details',
      subtitle: 'Both are optional.',
      submitLabel: 'Assign',
      fields: const [
        FieldSpec('expectedVisitAt', 'Expected visit time', hint: 'YYYY-MM-DD HH:MM'),
        FieldSpec('assignmentNotes', 'Assignment notes', multiline: true, hint: 'Scheduling or access notes'),
      ],
    );
    if (details == null) return;
    final visitAtText = details['expectedVisitAt']?.trim() ?? '';
    if (visitAtText.isNotEmpty && DateTime.tryParse(visitAtText) == null) {
      session.showToast('Expected visit time is not a valid date.', error: true);
      return;
    }
    final ok = await session.send('POST', '/api/on-site/requests/${recordId(r)}/assign', body: {
      'engineerId': engineerId,
      if (visitAtText.isNotEmpty) 'expectedVisitAt': DateTime.parse(visitAtText).toUtc().toIso8601String(),
      'assignmentNotes': details['assignmentNotes']?.trim() ?? '',
    }, success: 'Engineer assigned.');
    if (ok && context.mounted) Navigator.of(context).pop(true);
  }

  Future<void> _updateStatus(BuildContext context, AppSession session, Map<String, dynamic> r) async {
    const statuses = ['open', 'assigned', 'engineer_en_route', 'work_in_progress', 'on_hold', 'cancelled'];
    final body = await showDynamicFormSheet(context, title: 'Update status', fields: [
      FieldSpec('status', 'Status', options: statuses),
      const FieldSpec('notes', 'Notes'),
    ]);
    if (body == null) return;
    var notes = body['notes'] ?? '';
    if (body['status'] == 'on_hold' && notes.trim().length < 3) {
      if (!context.mounted) return;
      // Holding a job always needs a reason; the notes field doubles as the reason if it was filled in.
      final reason = await _askHoldReason(context);
      if (reason == null) return;
      notes = reason;
    }
    final ok = await session.send('POST', '/api/on-site/requests/${recordId(r)}/status', body: {'status': body['status'], 'notes': notes, if (body['status'] == 'on_hold') 'holdReason': notes}, success: 'Status updated.');
    if (ok && context.mounted) Navigator.of(context).pop(true);
  }

  Future<void> _closeJob(BuildContext context, AppSession session, Map<String, dynamic> r) async {
    final closed = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => OnsiteCloseScreen(job: r)));
    if (closed == true && context.mounted) Navigator.of(context).pop(true);
  }

  /// Asks why a job is being put on hold. Null if they back out.
  Future<String?> _askHoldReason(BuildContext context) async {
    final body = await showDynamicFormSheet(
      context,
      title: 'Put on hold',
      subtitle: 'Say why, so the office knows what the job is waiting for.',
      submitLabel: 'Put on hold',
      fields: const [FieldSpec('reason', 'Reason', required: true, multiline: true, autofocus: true, hint: 'e.g. Customer not home, waiting for access')],
    );
    final reason = body?['reason']?.trim();
    return reason == null || reason.isEmpty ? null : reason;
  }
}
