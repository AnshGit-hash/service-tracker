import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../../../widgets/dynamic_form_sheet.dart';
import '../firm_data.dart';
import '../../shared/access_notice.dart';

class ContactsTab extends StatefulWidget {
  const ContactsTab({super.key});
  @override
  State<ContactsTab> createState() => _ContactsTabState();
}

class _ContactsTabState extends State<ContactsTab> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true;
  final _query = TextEditingController();
  String _type = 'all';

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final d = context.watch<FirmData>();
    final q = _query.text.trim().toLowerCase();
    final list = d.contacts.where((c) => _type == 'all' || '${c['type'] ?? 'customer'}' == _type).where((c) => q.isEmpty || prettyJson(c).toLowerCase().contains(q)).toList();

    return Scaffold(
      appBar: AppHeader(title: 'Contacts', subtitle: '${d.contacts.length} customers and dealers'),
      floatingActionButton: WriteFab(
        onPressed: () => _create(d),
        child: const Icon(PhosphorIconsRegular.plus),
      ),
      body: Padding(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 0),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ScSearchBar(controller: _query, hint: 'Name, phone or address', onChanged: (_) => setState(() {})),
            const SizedBox(height: 10),
            FilterChips(
              options: const ['all', 'customer', 'dealer'],
              value: _type,
              labelBuilder: (o) => const {'all': 'All', 'customer': 'Customers', 'dealer': 'Dealers'}[o] ?? o,
              onChanged: (v) => setState(() => _type = v),
            ),
            const SizedBox(height: 12),
            Expanded(
              child: list.isEmpty
                  ? EmptyState(icon: PhosphorIconsRegular.addressBook, text: d.contacts.isEmpty ? 'No contacts yet.' : 'No contacts match.')
                  : ListView.separated(
                      padding: const EdgeInsets.only(bottom: 90),
                      itemCount: list.length,
                      separatorBuilder: (_, _) => const SizedBox(height: 9),
                      itemBuilder: (context, i) {
                        final c = list[i];
                        return ScListRow(
                          title: '${c['name'] ?? ''}',
                          sub: '${c['phone'] ?? ''}',
                          tag: ScTag(labelize('${c['type'] ?? 'customer'}'), bg: '${c['type']}' == 'dealer' ? AppColors.accent800 : AppColors.neutral800, fg: '${c['type']}' == 'dealer' ? AppColors.accent100 : AppColors.neutral100, small: true),
                          icon: PhosphorIconsRegular.mapPin,
                          meta: '${c['address'] ?? ''}'.isEmpty ? '${c['email'] ?? '—'}' : '${c['address']}',
                          onTap: () => _edit(d, c),
                        );
                      },
                    ),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _create(FirmData d) async {
    final body = await showDynamicFormSheet(context, title: 'Add contact', submitLabel: 'Add', fields: const [
      FieldSpec('name', 'Name', required: true),
      FieldSpec('phone', 'Phone', required: true),
      FieldSpec('email', 'Email'),
      FieldSpec('type', 'Type', options: ['customer', 'dealer']),
      FieldSpec('address', 'Address'),
    ]);
    if (body != null) await d.send('POST', '/api/firm-admin/contacts', body: body, success: 'Contact added.', reloadKeys: ['contacts']);
  }

  Future<void> _edit(FirmData d, Map<String, dynamic> c) async {
    final body = await showDynamicFormSheet(context, title: 'Edit contact', submitLabel: 'Save', initial: c.map((k, v) => MapEntry(k, '$v')), fields: const [
      FieldSpec('name', 'Name', required: true),
      FieldSpec('phone', 'Phone', required: true),
      FieldSpec('email', 'Email'),
      FieldSpec('type', 'Type', options: ['customer', 'dealer']),
      FieldSpec('address', 'Address'),
    ]);
    if (body != null) await d.send('PUT', '/api/firm-admin/contacts', body: {...body, 'contactId': recordId(c)}, success: 'Contact updated.', reloadKeys: ['contacts']);
  }
}
