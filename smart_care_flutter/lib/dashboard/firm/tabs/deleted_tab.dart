import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../core/rma_row.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../../shared/error_retry.dart';
import '../deleted_request_detail_screen.dart';
import '../firm_data.dart';

/// Read-only audit log of deleted service requests (firmAdmin only).
class DeletedTab extends StatelessWidget {
  const DeletedTab({super.key});
  @override
  Widget build(BuildContext context) {
    final d = context.watch<FirmData>();
    return Scaffold(
      appBar: AppHeader(title: 'Deletion log', subtitle: '${d.deletionLogs.length} ${d.deletionLogs.length == 1 ? 'record' : 'records'}'),
      body: d.deletionLogs.isEmpty
          ? (d.errors.containsKey('deleted')
              ? Center(child: ErrorRetry(message: d.errors['deleted']!, onRetry: () => d.reload(['deleted'])))
              : const EmptyState(icon: PhosphorIconsRegular.clockCounterClockwise, text: 'No deletions logged.'))
          : ListView.separated(
              padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
              itemCount: d.deletionLogs.length,
              separatorBuilder: (_, _) => const SizedBox(height: 9),
              itemBuilder: (context, i) {
                final log = d.deletionLogs[i];
                final lines = rmaRowLines(code: log['rmaCode'], customer: log['requesterName']);
                return ScListRow(
                  title: lines.title,
                  monoTitle: lines.titleIsCode,
                  sub: lines.sub,
                  tag: const SizedBox.shrink(),
                  icon: PhosphorIconsRegular.trash,
                  meta: 'Deleted by ${log['deletedBy'] ?? '—'} · ${formatDate(log['deletedAt'])}',
                  onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => DeletedRequestDetailScreen(id: recordId(log)))),
                );
              },
            ),
    );
  }
}
