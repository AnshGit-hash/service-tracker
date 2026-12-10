import 'package:flutter/material.dart';

import '../../core/helpers.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/sheet_scaffold.dart';
import 'master_admin_data.dart';

/// A firm's access state as the Founder reads it.
String accessStateLabel(Object? state) {
  switch ('$state') {
    case 'grace':
      return 'Grace period';
    case 'readOnly':
      return 'View only';
    case 'blocked':
      return 'Blocked';
    case 'active':
      return 'Active';
  }
  return '—';
}

/// "Pro" / "Pro (customized)" from a firm row's `plan` and `overridden` (GET /api/master-admin/firms).
String firmTemplateLabel(Map<String, dynamic> firm) {
  final plan = firm['plan'];
  final name = plan is Map && '${plan['name'] ?? ''}'.isNotEmpty ? '${plan['name']}' : null;
  if (name == null) return '—';
  return firm['overridden'] == true ? '$name (customized)' : name;
}

/// "14 of 20 modules on" when the server sent the counts.
String? firmModulesLabel(Map<String, dynamic> firm) {
  final on = firm['modulesOn'];
  final total = firm['modulesTotal'];
  return on is num && total is num ? '${on.toInt()} of ${total.toInt()} modules on' : null;
}

/// The date the firm's access runs to, from `access.expiresOn` (new server) or the old expiry field.
dynamic firmExpiry(Map<String, dynamic> firm) {
  final access = firm['access'];
  if (access is Map && access['expiresOn'] != null) return access['expiresOn'];
  return firm['subscriptionExpiryDate'];
}

/// Entry sheet for a firm/service-centre's access: the expiry date, or a
/// recorded payment (which extends it). Module and limit editing is web-only.
///
/// The expiry edit calls `PUT /api/master-admin/firms/{id}/access`, which sets the
/// date and nothing else: no user is activated or deactivated (the old
/// `/subscription` call used to switch every user of the firm).
Future<void> showSubscriptionSheet(BuildContext context, MasterAdminData d, Map<String, dynamic> firm) {
  final access = firm['access'];
  final modules = firmModulesLabel(firm);
  return showScSheet(
    context,
    title: '${firm['name'] ?? ''}',
    subtitle: 'Access',
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        FactCard(rows: [
          FactRow(k: 'Template', v: firmTemplateLabel(firm)),
          FactRow(k: 'Access', v: accessStateLabel(access is Map ? access['state'] : null)),
          FactRow(k: 'Expires', v: formatDate(firmExpiry(firm))),
          if (modules != null) FactRow(k: 'Modules', v: modules),
          FactRow(k: 'Requests', v: '${firm['monthlyRequestCount'] ?? 0}'),
        ]),
        const SizedBox(height: 10),
        Text('Modules and limits are edited on the web dashboard, not in the app.', style: TextStyle(fontSize: 11.5, height: 1.4, color: AppColors.textMuted(0.55))),
        const SizedBox(height: 16),
        ScButton(
          label: 'Change expiry date',
          icon: PhosphorIconsRegular.calendarBlank,
          expand: true,
          onTap: () {
            Navigator.of(context).pop();
            _showExpirySheet(context, d, firm);
          },
        ),
        const SizedBox(height: 9),
        ScButton(
          label: 'Record payment',
          icon: PhosphorIconsRegular.receipt,
          kind: ScButtonKind.secondary,
          expand: true,
          onTap: () {
            Navigator.of(context).pop();
            _showPaymentSheet(context, d, firm);
          },
        ),
      ],
    ),
  );
}

final _ymd = RegExp(r'^\d{4}-\d{2}-\d{2}$');

/// The body of `PUT /api/master-admin/firms/{id}/access` for what was typed: a `YYYY-MM-DD` date, or
/// null for "no expiry" when empty. Returns null (not a body) when the text is not a real date.
Map<String, dynamic>? accessUpdateBody(String text, {String? note}) {
  final t = text.trim();
  if (t.isNotEmpty) {
    final parsed = DateTime.tryParse(t);
    if (!_ymd.hasMatch(t) || parsed == null || parsed.toIso8601String().substring(0, 10) != t) return null;
  }
  return {'expiryDate': t.isEmpty ? null : t, if (note != null && note.trim().isNotEmpty) 'note': note.trim()};
}

Future<void> _showExpirySheet(BuildContext context, MasterAdminData d, Map<String, dynamic> firm) async {
  final expiry = TextEditingController(text: dateInput(firmExpiry(firm)));
  List<String> collections = [];
  try {
    final res = await d.session.api.request('GET', '/api/master-admin/tally-collections');
    collections = (res.data as List).cast<String>();
  } catch (_) {}
  if (!context.mounted) return;

  final before = <String>{...((firm['accessibleTallyCollections'] as List?)?.cast<String>() ?? [])};
  final selectedCollections = <String>{...before};

  await showScSheet(
    context,
    title: 'Change expiry date',
    subtitle: 'This only moves the date. No user is switched on or off.',
    child: StatefulBuilder(builder: (context, setState) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ScField(label: 'Expiry date (empty = no expiry)', controller: expiry, hint: 'YYYY-MM-DD'),
          if (collections.isNotEmpty) ...[
            const SizedBox(height: 16),
            const SectionLabel('Tally collections'),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: collections.map((c) {
                final sel = selectedCollections.contains(c);
                return Material(
                  color: Colors.transparent,
                  child: InkWell(
                    onTap: () => setState(() => sel ? selectedCollections.remove(c) : selectedCollections.add(c)),
                    borderRadius: BorderRadius.circular(20),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
                      decoration: BoxDecoration(border: Border.all(color: sel ? AppColors.accent : AppColors.divider), borderRadius: BorderRadius.circular(20)),
                      child: Text(c, style: TextStyle(fontSize: 11, color: sel ? AppColors.accent : AppColors.text)),
                    ),
                  ),
                );
              }).toList(),
            ),
          ],
          const SizedBox(height: 16),
          ScButton(
            label: 'Save',
            expand: true,
            onTap: () async {
              final body = accessUpdateBody(expiry.text);
              if (body == null) {
                d.session.showToast('Enter the date as YYYY-MM-DD, for example 2027-03-31.', error: true);
                return;
              }
              Navigator.of(context).pop();
              final ok = await d.send('PUT', '/api/master-admin/firms/${recordId(firm)}/access', body: body, success: 'Expiry updated.', refresh: selectedCollections.length == before.length && selectedCollections.containsAll(before));
              // The Tally collections are a setting, not an access item; they keep their own call, only when changed.
              if (ok && !(selectedCollections.length == before.length && selectedCollections.containsAll(before))) {
                await d.send('PUT', '/api/master-admin/firms/${recordId(firm)}/subscription', body: {'accessibleTallyCollections': selectedCollections.toList()}, success: 'Tally collections updated.');
              }
            },
          ),
        ],
      );
    }),
  );
}

Future<void> _showPaymentSheet(BuildContext context, MasterAdminData d, Map<String, dynamic> firm) async {
  final amount = TextEditingController();
  final bankTxnId = TextEditingController();
  final months = TextEditingController(text: '12');
  String mode = 'bank_transfer';

  await showScSheet(
    context,
    title: 'Record payment',
    subtitle: '${firm['name'] ?? ''}',
    child: StatefulBuilder(builder: (context, setState) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ScField(label: 'Amount (₹)', controller: amount),
          const SizedBox(height: 12),
          const SectionLabel('Mode', padding: EdgeInsets.only(bottom: 6)),
          Wrap(
            spacing: 8,
            children: ['bank_transfer', 'upi', 'cheque', 'cash', 'card'].map((m) {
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
          ScField(label: 'Bank transaction ID (optional)', controller: bankTxnId),
          const SizedBox(height: 12),
          ScField(label: 'Duration (months)', controller: months),
          const SizedBox(height: 16),
          ScButton(
            label: 'Record payment',
            expand: true,
            onTap: () async {
              final amt = num.tryParse(amount.text.trim());
              final dur = int.tryParse(months.text.trim());
              if (amt == null || amt <= 0 || dur == null || dur <= 0) {
                d.session.showToast('Enter a valid amount and duration.', error: true);
                return;
              }
              Navigator.of(context).pop();
              await d.send('POST', '/api/master-admin/transactions', body: {
                'firmId': recordId(firm),
                'amount': amt,
                'paymentMode': mode,
                'bankTransactionId': bankTxnId.text.trim().isEmpty ? null : bankTxnId.text.trim(),
                'durationMonths': dur,
              }, success: 'Payment recorded.');
            },
          ),
        ],
      );
    }),
  );
}

/// Read-only payment history for one firm.
Future<void> showTransactionHistorySheet(BuildContext context, MasterAdminData d, Map<String, dynamic> firm) async {
  List<Map<String, dynamic>> txns = [];
  String? error;
  try {
    final res = await d.session.api.request('GET', '/api/master-admin/transactions', query: {'firmId': recordId(firm)});
    txns = normalizeItems(res.data);
  } catch (e) {
    error = friendlyError(e);
  }
  if (!context.mounted) return;
  showScSheet(
    context,
    title: '${firm['name'] ?? ''}',
    subtitle: 'Payment history',
    child: error != null
        ? Text(error, style: const TextStyle(fontSize: 12, color: AppColors.dangerText))
        : txns.isEmpty
            ? const EmptyState(icon: PhosphorIconsRegular.receipt, text: 'No payments recorded.')
            : Column(
                children: txns
                    .map((t) => Padding(
                          padding: const EdgeInsets.only(bottom: 9),
                          child: Container(
                            padding: const EdgeInsets.all(12),
                            decoration: BoxDecoration(color: AppColors.bg, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
                            child: Row(children: [
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(formatRupees(t['amount'] ?? 0), style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500)),
                                    const SizedBox(height: 3),
                                    Text('${labelize('${t['paymentMode'] ?? ''}')} · ${formatDate(t['createdAt'])}', style: TextStyle(fontSize: 11, color: AppColors.textMuted(0.5))),
                                  ],
                                ),
                              ),
                              ScTag(t['status'] == 'pending' ? 'Pending' : 'Paid', bg: t['status'] == 'pending' ? AppColors.neutral900 : AppColors.accent800, fg: t['status'] == 'pending' ? AppColors.textMuted(0.5) : AppColors.accent100, small: true),
                            ]),
                          ),
                        ))
                    .toList(),
              ),
  );
}
