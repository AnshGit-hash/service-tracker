import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/helpers.dart';
import '../../core/session.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/dynamic_form_sheet.dart';
import '../shared/error_retry.dart';
import 'installation_detail_screen.dart';
import '../shared/access_notice.dart';

/// Office-facing installation list — mirrors the website's Installation tab
/// (create, search, tap into full detail). See API_REFERENCE.md
/// `installation` / lib/services/installation.service.ts.
class InstallationsTab extends StatefulWidget {
  const InstallationsTab({super.key});
  @override
  State<InstallationsTab> createState() => _InstallationsTabState();
}

class _InstallationsTabState extends State<InstallationsTab> {
  bool _loading = true;
  String? _error;
  List<Map<String, dynamic>> _installations = [];
  final _query = TextEditingController();

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final session = context.read<AppSession>();
    try {
      final res = await session.api.request('GET', '/api/installation/requests');
      _installations = normalizeItems(res.data);
      _error = null;
    } catch (e) {
      _error = friendlyError(e);
    }
    if (mounted) setState(() => _loading = false);
  }

  List<Map<String, dynamic>> get _filtered {
    final q = _query.text.trim().toLowerCase();
    if (q.isEmpty) return _installations;
    return _installations.where((inst) {
      final customer = (inst['customerDetails'] as Map?) ?? const {};
      final engineers = (inst['assignedEngineers'] as List? ?? []).cast<Map>();
      return [
        inst['installationCode'],
        customer['name'],
        customer['phone'],
        customer['address'],
        inst['status'],
        ...engineers.map((e) => e['engineerName']),
      ].any((v) => '${v ?? ''}'.toLowerCase().contains(q));
    }).toList();
  }

  Future<void> _create() async {
    final session = context.read<AppSession>();
    final body = await showDynamicFormSheet(
      context,
      title: 'New installation',
      subtitle: "You'll assign engineers, upload the bill, and record installed items separately.",
      submitLabel: 'Create',
      fields: const [
        FieldSpec('name', 'Customer name', required: true),
        FieldSpec('phone', 'Phone', required: true),
        FieldSpec('alternatePhone', 'Alternate phone'),
        FieldSpec('address', 'Installation address', required: true, multiline: true),
        FieldSpec('pincode', 'Pincode'),
        FieldSpec('totalCharge', 'Expected total charge (₹)', hint: 'From the bill, if known'),
      ],
    );
    if (body == null || !mounted) return;
    try {
      final res = await session.api.request('POST', '/api/installation/requests', body: {
        'customerDetails': {
          'name': body['name']?.trim(),
          'phone': body['phone']?.trim(),
          'alternatePhone': body['alternatePhone']?.trim() ?? '',
          'address': body['address']?.trim(),
          'pincode': body['pincode']?.trim() ?? '',
        },
        if ((body['totalCharge'] ?? '').trim().isNotEmpty) 'totalCharge': num.tryParse(body['totalCharge']!.trim()),
      });
      final code = res.data is Map ? (res.data as Map)['installationCode'] : null;
      session.showToast(code == null ? 'Installation created.' : 'Ticket $code created.');
      _load();
    } catch (e) {
      session.showToast(friendlyError(e), error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final rows = _filtered;
    return Scaffold(
      appBar: AppHeader(title: 'Installations', subtitle: _loading && _installations.isEmpty ? null : '${_installations.length} ${_installations.length == 1 ? 'ticket' : 'tickets'}'),
      floatingActionButton: WriteFab(onPressed: _create, child: const Icon(PhosphorIconsRegular.plus)),
      body: Padding(
        padding: const EdgeInsets.fromLTRB(14, 4, 14, 0),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ScSearchBar(controller: _query, hint: 'Code, customer, phone, engineer', onChanged: (_) => setState(() {})),
            const SizedBox(height: 12),
            Expanded(
              child: _loading && _installations.isEmpty
                  ? const Center(child: CircularProgressIndicator())
                  : RefreshIndicator(
                      onRefresh: _load,
                      child: rows.isEmpty
                          ? ListView(
                              physics: const AlwaysScrollableScrollPhysics(),
                              children: [
                                if (_error != null && _installations.isEmpty)
                                  ErrorRetry(message: _error!, onRetry: _load)
                                else
                                  EmptyState(icon: PhosphorIconsRegular.wrench, text: _installations.isEmpty ? 'No installations yet.' : 'No installations match.'),
                              ],
                            )
                          : ListView.separated(
                              physics: const AlwaysScrollableScrollPhysics(),
                              padding: const EdgeInsets.only(bottom: 24),
                              itemCount: rows.length,
                              separatorBuilder: (_, _) => const SizedBox(height: 9),
                              itemBuilder: (context, i) => _row(rows[i]),
                            ),
                    ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _row(Map<String, dynamic> inst) {
    final customer = (inst['customerDetails'] as Map?) ?? const {};
    final engineers = (inst['assignedEngineers'] as List? ?? []).cast<Map>();
    return ScListRow(
      title: '${customer['name'] ?? ''}',
      sub: '${inst['installationCode'] ?? ''} · ${customer['phone'] ?? ''}',
      tag: ScTag.status('${inst['status'] ?? 'scheduled'}'),
      icon: PhosphorIconsRegular.wrench,
      meta: engineers.isEmpty ? 'Unassigned' : engineers.map((e) => '${e['engineerName']}').join(' & '),
      onTap: () async {
        await Navigator.of(context).push(MaterialPageRoute(builder: (_) => InstallationDetailScreen(installation: inst)));
        _load();
      },
    );
  }
}
