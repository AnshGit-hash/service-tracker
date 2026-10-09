import 'package:flutter/material.dart';

import '../../core/helpers.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/sheet_scaffold.dart';
import 'master_admin_data.dart';

/// Entry sheet for a firm/service-centre's subscription: settings (tier,
/// expiry, WhatsApp, Tally collections) or record-payment, matching the
/// original `_SubscriptionDialog`'s two sub-sections. Both act on
/// `PUT /api/master-admin/firms/{id}/subscription` — confirmed this
/// applies to service-centre firms too (they're the same `firms`
/// collection, just `type: 'service-center'`).
Future<void> showSubscriptionSheet(BuildContext context, MasterAdminData d, Map<String, dynamic> firm) {
  return showScSheet(
    context,
    title: '${firm['name'] ?? ''}',
    subtitle: 'Subscription',
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        FactCard(rows: [
          FactRow(k: 'Plan', v: labelize('${firm['subscriptionTier'] ?? '—'}')),
          FactRow(k: 'Expires', v: formatDate(firm['subscriptionExpiryDate'])),
          FactRow(k: 'Requests', v: '${firm['monthlyRequestCount'] ?? 0}'),
        ]),
        const SizedBox(height: 16),
        ScButton(
          label: 'Update settings',
          icon: PhosphorIconsRegular.crownSimple,
          expand: true,
          onTap: () {
            Navigator.of(context).pop();
            _showSettingsSheet(context, d, firm);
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

Future<void> _showSettingsSheet(BuildContext context, MasterAdminData d, Map<String, dynamic> firm) async {
  List<String> collections = [];
  try {
    final res = await d.session.api.request('GET', '/api/master-admin/tally-collections');
    collections = (res.data as List).cast<String>();
  } catch (_) {}
  if (!context.mounted) return;

  String tier = '${firm['subscriptionTier'] ?? 'basic'}';
  final expiry = TextEditingController(text: dateInput(firm['subscriptionExpiryDate']));
  bool whatsapp = firm['enableWhatsApp'] != false;
  final selectedCollections = <String>{...((firm['accessibleTallyCollections'] as List?)?.cast<String>() ?? [])};

  await showScSheet(
    context,
    title: 'Subscription settings',
    child: StatefulBuilder(builder: (context, setState) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const SectionLabel('Plan'),
          Row(children: [
            Expanded(child: RadioRow(label: 'Basic', selected: tier == 'basic', onTap: () => setState(() => tier = 'basic'))),
          ]),
          const SizedBox(height: 8),
          Row(children: [
            Expanded(child: RadioRow(label: 'Advanced', selected: tier == 'advanced', onTap: () => setState(() => tier = 'advanced'))),
          ]),
          const SizedBox(height: 12),
          ScField(label: 'Expiry date', controller: expiry, hint: 'YYYY-MM-DD'),
          const SizedBox(height: 12),
          Material(
            color: Colors.transparent,
            child: InkWell(
              onTap: () => setState(() => whatsapp = !whatsapp),
              borderRadius: BorderRadius.circular(AppRadius.md),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
                decoration: BoxDecoration(border: Border.all(color: AppColors.divider), borderRadius: BorderRadius.circular(AppRadius.md)),
                child: Row(children: [
                  Icon(whatsapp ? PhosphorIconsFill.checkSquare : PhosphorIconsRegular.square, size: 18, color: whatsapp ? AppColors.accent : AppColors.textMuted(0.4)),
                  const SizedBox(width: 10),
                  const Text('WhatsApp notifications enabled', style: TextStyle(fontSize: 13)),
                ]),
              ),
            ),
          ),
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
              Navigator.of(context).pop();
              await d.send('PUT', '/api/master-admin/firms/${recordId(firm)}/subscription', body: {
                'subscriptionTier': tier,
                'subscriptionExpiryDate': expiry.text.trim().isEmpty ? null : DateTime.tryParse(expiry.text.trim())?.toIso8601String(),
                'enableWhatsApp': whatsapp,
                'accessibleTallyCollections': selectedCollections.toList(),
              }, success: 'Subscription updated.');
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
