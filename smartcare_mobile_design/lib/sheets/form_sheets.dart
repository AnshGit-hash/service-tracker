import 'package:flutter/material.dart';
import '../models/models.dart';
import '../widgets/common.dart';
import '../widgets/sheet_scaffold.dart';

Future<void> showNewJobSheet(BuildContext context, {required void Function(String name, String phone, String addr, String problem) onCreate}) {
  final name = TextEditingController();
  final phone = TextEditingController();
  final addr = TextEditingController();
  final problem = TextEditingController();
  return showScSheet(
    context,
    title: 'New on-site ticket',
    subtitle: 'Field visit request',
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        ScField(label: 'Customer name', controller: name, hint: 'e.g. Sunrise Apartments'),
        const SizedBox(height: 12),
        ScField(label: 'Phone', controller: phone, hint: '+91 98765 43210'),
        const SizedBox(height: 12),
        ScField(label: 'Address', controller: addr, hint: 'Site address'),
        const SizedBox(height: 12),
        ScField(label: 'Problem', controller: problem, hint: 'What needs attention?', maxLines: 3),
        const SizedBox(height: 16),
        ScButton(
          label: 'Create ticket',
          expand: true,
          onTap: () {
            Navigator.of(context).pop();
            onCreate(
              name.text.trim().isEmpty ? 'Walk-in customer' : name.text.trim(),
              phone.text.trim(),
              addr.text.trim(),
              problem.text.trim(),
            );
          },
        ),
      ],
    ),
  );
}

Future<void> showNewMemberSheet(
  BuildContext context, {
  String title = 'Add to the team',
  String subtitle = 'Employee or engineer',
  String submitLabel = 'Create account',
  required void Function(String name, String phone, TeamRole role, String area) onCreate,
}) {
  final name = TextEditingController();
  final phone = TextEditingController();
  final area = TextEditingController();
  TeamRole role = TeamRole.employee;
  return showScSheet(
    context,
    title: title,
    subtitle: subtitle,
    child: StatefulBuilder(builder: (context, setState) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ScField(label: 'Name', controller: name, hint: 'Full name'),
          const SizedBox(height: 12),
          ScField(label: 'Phone', controller: phone, hint: '+91 98765 43210'),
          const SizedBox(height: 12),
          ScField(label: 'Area / pincode', controller: area, hint: 'e.g. Zone 3 · 440012'),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(child: RadioRow(label: 'Employee', selected: role == TeamRole.employee, onTap: () => setState(() => role = TeamRole.employee))),
              const SizedBox(width: 8),
              Expanded(child: RadioRow(label: 'Engineer', selected: role == TeamRole.engineer, onTap: () => setState(() => role = TeamRole.engineer))),
            ],
          ),
          const SizedBox(height: 16),
          ScButton(
            label: submitLabel,
            expand: true,
            onTap: () {
              Navigator.of(context).pop();
              onCreate(name.text.trim().isEmpty ? 'New contact' : name.text.trim(), phone.text.trim(), role, area.text.trim());
            },
          ),
        ],
      );
    }),
  );
}

Future<void> showNewPaymentSheet(BuildContext context, {required List<String> firmNames, String? initialFirm, required void Function(String firm, num amount, String mode) onCreate}) {
  final amount = TextEditingController();
  final notes = TextEditingController();
  String firm = initialFirm ?? (firmNames.isNotEmpty ? firmNames.first : '');
  String mode = 'Bank transfer';
  const modes = ['Bank transfer', 'UPI', 'Cheque', 'Cash', 'Card'];
  return showScSheet(
    context,
    title: 'Record a payment',
    subtitle: 'Subscription transaction',
    child: StatefulBuilder(builder: (context, setState) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const SectionLabel('Firm'),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: firmNames.map((f) {
              final sel = f == firm;
              return Material(
                color: Colors.transparent,
                child: InkWell(
                  onTap: () => setState(() => firm = f),
                  borderRadius: BorderRadius.circular(20),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                    decoration: BoxDecoration(border: Border.all(color: sel ? const Color(0xFFF52E2F) : const Color(0x29CFCFCF)), borderRadius: BorderRadius.circular(20)),
                    child: Text(f, style: TextStyle(fontSize: 12, color: sel ? const Color(0xFFF52E2F) : null)),
                  ),
                ),
              );
            }).toList(),
          ),
          const SizedBox(height: 14),
          ScField(label: 'Amount (₹)', controller: amount, hint: '42000'),
          const SizedBox(height: 12),
          const SectionLabel('Mode'),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: modes.map((m) {
              final sel = m == mode;
              return Material(
                color: Colors.transparent,
                child: InkWell(
                  onTap: () => setState(() => mode = m),
                  borderRadius: BorderRadius.circular(20),
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 7),
                    decoration: BoxDecoration(border: Border.all(color: sel ? const Color(0xFFF52E2F) : const Color(0x29CFCFCF)), borderRadius: BorderRadius.circular(20)),
                    child: Text(m, style: TextStyle(fontSize: 12, color: sel ? const Color(0xFFF52E2F) : null)),
                  ),
                ),
              );
            }).toList(),
          ),
          const SizedBox(height: 12),
          ScField(label: 'Notes (optional)', controller: notes, hint: 'e.g. Renewal for another year'),
          const SizedBox(height: 16),
          ScButton(
            label: 'Record payment',
            expand: true,
            onTap: firm.isEmpty
                ? null
                : () {
                    Navigator.of(context).pop();
                    final amt = num.tryParse(amount.text.trim()) ?? 0;
                    onCreate(firm, amt, mode);
                  },
          ),
        ],
      );
    }),
  );
}
