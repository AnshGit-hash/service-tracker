import 'package:flutter/material.dart';

import '../../core/helpers.dart';
import '../../widgets/common.dart';
import '../../widgets/sheet_scaffold.dart';
import 'master_admin_data.dart';
import '../../core/store_policy.dart';

/// Approve a registration inquiry into a real firm + admin account —
/// `POST /api/master-admin/approve-registration`. See
/// `lib/services/register.service.ts` for the exact required fields
/// (verified directly against source, not just notes).
Future<void> showApproveRegistrationSheet(BuildContext context, MasterAdminData d, Map<String, dynamic> inquiry) {
  final firmName = TextEditingController(text: '${inquiry['firmName'] ?? ''}');
  final firmEmail = TextEditingController(text: '${inquiry['email'] ?? ''}');
  final firmPhone = TextEditingController(text: '${inquiry['phone'] ?? ''}');
  final address = TextEditingController(text: '${inquiry['address'] ?? ''}');
  final website = TextEditingController(text: '${inquiry['website'] ?? ''}');
  final adminName = TextEditingController(text: '${inquiry['adminName'] ?? inquiry['name'] ?? ''}');
  final adminEmail = TextEditingController(text: '${inquiry['adminEmail'] ?? inquiry['email'] ?? ''}');
  final adminPhone = TextEditingController(text: '${inquiry['adminPhone'] ?? inquiry['phone'] ?? ''}');
  final password = TextEditingController();
  final months = TextEditingController(text: '1');
  final initialAmount = TextEditingController();
  String role = '${inquiry['role'] ?? 'firmAdmin'}';
  if (role != 'service-center') role = 'firmAdmin';

  return showScSheet(
    context,
    title: 'Approve & create account',
    subtitle: 'Creates the firm + admin login',
    child: StatefulBuilder(builder: (context, setState) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const SectionLabel('Account type'),
          Row(children: [
            Expanded(child: RadioRow(label: 'Distributor', selected: role == 'firmAdmin', onTap: () => setState(() => role = 'firmAdmin'))),
          ]),
          const SizedBox(height: 8),
          Row(children: [
            Expanded(child: RadioRow(label: 'Service centre', selected: role == 'service-center', onTap: () => setState(() => role = 'service-center'))),
          ]),
          const SizedBox(height: 16),
          const SectionLabel('Firm'),
          ScField(label: 'Firm name', controller: firmName),
          const SizedBox(height: 10),
          ScField(label: 'Firm email', controller: firmEmail),
          const SizedBox(height: 10),
          ScField(label: 'Firm phone', controller: firmPhone),
          const SizedBox(height: 10),
          ScField(label: 'Address', controller: address),
          const SizedBox(height: 10),
          ScField(label: 'Website (optional)', controller: website),
          const SizedBox(height: 16),
          const SectionLabel('Admin login'),
          ScField(label: 'Admin name', controller: adminName),
          const SizedBox(height: 10),
          ScField(label: 'Admin email', controller: adminEmail),
          const SizedBox(height: 10),
          ScField(label: 'Admin phone', controller: adminPhone),
          const SizedBox(height: 10),
          ScField(label: 'Password', controller: password, obscure: true),
          const SizedBox(height: 16),
          if (!hideBusinessSubscriptionUi) ...[
            const SectionLabel('Subscription'),
            ScField(label: 'Validity (months)', controller: months),
            const SizedBox(height: 10),
            ScField(label: 'Initial payment (optional, ₹)', controller: initialAmount),
          ],
          const SizedBox(height: 18),
          ScButton(
            label: 'Approve and create',
            expand: true,
            onTap: () async {
              if (firmName.text.trim().isEmpty || adminName.text.trim().isEmpty || adminEmail.text.trim().isEmpty || adminPhone.text.trim().isEmpty || password.text.length < 6) {
                d.session.showToast('Fill every field (password at least 6 characters).', error: true);
                return;
              }
              Navigator.of(context).pop();
              final amt = num.tryParse(initialAmount.text.trim());
              await d.send('POST', '/api/master-admin/approve-registration', body: {
                'inquiryId': recordId(inquiry),
                'role': role,
                'firmName': firmName.text.trim(),
                'firmEmail': firmEmail.text.trim(),
                'firmPhone': firmPhone.text.trim(),
                'address': address.text.trim(),
                'website': website.text.trim(),
                'adminName': adminName.text.trim(),
                'adminEmail': adminEmail.text.trim(),
                'adminPhone': adminPhone.text.trim(),
                'password': password.text,
                'subscriptionValidity': int.tryParse(months.text.trim()) ?? 1,
                if (amt != null && amt > 0) 'initialPayment': {'amount': amt, 'mode': 'bank_transfer'},
              }, success: 'Account created.');
            },
          ),
        ],
      );
    }),
  );
}
