import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../sheets/status_update_sheet.dart' show kServiceStatuses;
import '../../../theme/app_theme.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../../../widgets/dynamic_form_sheet.dart';
import '../../../widgets/sheet_scaffold.dart';
import '../firm_data.dart';
import '../../shared/access_notice.dart';

class CompaniesTab extends StatefulWidget {
  const CompaniesTab({super.key});
  @override
  State<CompaniesTab> createState() => _CompaniesTabState();
}

class _CompaniesTabState extends State<CompaniesTab> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true;
  final _query = TextEditingController();

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final d = context.watch<FirmData>();
    final q = _query.text.trim().toLowerCase();
    final list = q.isEmpty ? d.companies : d.companies.where((c) => prettyJson(c).toLowerCase().contains(q)).toList();

    return Scaffold(
      appBar: AppHeader(title: 'Companies', subtitle: '${d.companies.length} brands'),
      floatingActionButton: WriteFab(
        onPressed: () => _create(d),
        child: const Icon(PhosphorIconsRegular.plus),
      ),
      body: Padding(
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 0),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ScSearchBar(controller: _query, hint: 'Search companies', onChanged: (_) => setState(() {})),
            const SizedBox(height: 12),
            Expanded(
              child: list.isEmpty
                  ? EmptyState(icon: PhosphorIconsRegular.buildings, text: d.companies.isEmpty ? 'No companies yet.' : 'No companies match.')
                  : ListView.separated(
                      padding: const EdgeInsets.only(bottom: 90),
                      itemCount: list.length,
                      separatorBuilder: (_, _) => const SizedBox(height: 9),
                      itemBuilder: (context, i) {
                        final c = list[i];
                        return ScListRow(
                          title: '${c['name'] ?? ''}',
                          sub: '${c['email'] ?? ''}',
                          tag: ScIconButton(icon: PhosphorIconsRegular.sliders, onTap: () => _commonDetails(d, c)),
                          icon: PhosphorIconsRegular.buildings,
                          meta: '${c['phone'] ?? c['contact'] ?? ''}',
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
    final body = await showDynamicFormSheet(context, title: 'Add company', submitLabel: 'Add', fields: const [
      FieldSpec('name', 'Company name', required: true),
      FieldSpec('email', 'Email'),
      FieldSpec('contact', 'Contact person'),
      FieldSpec('website', 'Website'),
      FieldSpec('address', 'Address'),
    ]);
    if (body != null) await d.send('POST', '/api/firm-admin/companies', body: body, success: 'Company added.', reloadKeys: ['companies']);
  }

  Future<void> _edit(FirmData d, Map<String, dynamic> c) async {
    final body = await showDynamicFormSheet(context, title: 'Edit company', submitLabel: 'Save', initial: c.map((k, v) => MapEntry(k, '$v')), fields: const [
      FieldSpec('name', 'Company name', required: true),
      FieldSpec('email', 'Email', required: true),
      FieldSpec('contact', 'Contact person'),
      FieldSpec('website', 'Website'),
      FieldSpec('address', 'Address'),
    ]);
    if (body != null) await d.send('PUT', '/api/firm-admin/companies/${recordId(c)}', body: body, success: 'Company updated.', reloadKeys: ['companies']);
  }

  /// Per-status "common values" suggestions — a small autocomplete-seed
  /// feature (e.g. the courier names / vendors this company's units
  /// usually go to at `gone_for_service`). See
  /// `lib/services/company.service.ts` `updateCompanyCommonDetails`: each
  /// save appends one deduped value onto `commonStatusDetails[status][key]`.
  Future<void> _commonDetails(FirmData d, Map<String, dynamic> c) async {
    Map<String, dynamic> details = {};
    try {
      final res = await d.session.api.request('GET', '/api/firm-admin/companies/${recordId(c)}/common-details');
      details = Map<String, dynamic>.from(res.data as Map? ?? {});
    } catch (e) {
      d.session.showToast(friendlyError(e), error: true);
      return;
    }
    if (!mounted) return;

    String status = kServiceStatuses.first;
    final key = TextEditingController();
    final value = TextEditingController();

    await showScSheet<void>(
      context,
      title: '${c['name'] ?? ''}',
      subtitle: 'Common details by status',
      child: StatefulBuilder(builder: (context, setState) {
        final forStatus = (details[status] as Map?) ?? {};
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const SectionLabel('Status'),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: kServiceStatuses.map((s) {
                final sel = s == status;
                return Material(
                  color: Colors.transparent,
                  child: InkWell(
                    onTap: () => setState(() => status = s),
                    borderRadius: BorderRadius.circular(20),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 6),
                      decoration: BoxDecoration(border: Border.all(color: sel ? AppColors.accent : AppColors.divider), borderRadius: BorderRadius.circular(20)),
                      child: Text(labelize(s), style: TextStyle(fontSize: 11, color: sel ? AppColors.accent : AppColors.text)),
                    ),
                  ),
                );
              }).toList(),
            ),
            const SizedBox(height: 14),
            if (forStatus.isEmpty)
              Text('No suggestions saved for this status yet.', style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.5)))
            else
              ...forStatus.entries.map((e) => Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: FactRow(k: e.key, v: (e.value as List).join(', ')),
                  )),
            const SizedBox(height: 14),
            Row(children: [
              Expanded(child: ScField(label: 'Field key', controller: key, hint: 'e.g. courierName')),
              const SizedBox(width: 9),
              Expanded(child: ScField(label: 'Value', controller: value, hint: 'e.g. VRL Logistics')),
            ]),
            const SizedBox(height: 14),
            ScButton(
              label: 'Save suggestion',
              expand: true,
              onTap: () async {
                if (key.text.trim().isEmpty || value.text.trim().isEmpty) return;
                final ok = await d.send('POST', '/api/firm-admin/companies/${recordId(c)}/common-details', body: {
                  'status': status,
                  'details': {key.text.trim(): value.text.trim()},
                }, success: 'Saved.', refresh: false);
                if (ok) {
                  final updated = Map<String, dynamic>.from(forStatus);
                  final existing = (updated[key.text.trim()] as List?)?.cast<String>() ?? [];
                  if (!existing.contains(value.text.trim())) existing.add(value.text.trim());
                  updated[key.text.trim()] = existing;
                  setState(() {
                    details = {...details, status: updated};
                    key.clear();
                    value.clear();
                  });
                }
              },
            ),
          ],
        );
      }),
    );
  }
}
