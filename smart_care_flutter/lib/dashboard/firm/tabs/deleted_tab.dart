import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../../core/helpers.dart';
import '../../../theme/ph_icons.dart';
import '../../../widgets/common.dart';
import '../firm_data.dart';

/// Read-only audit log of deleted service requests (firmAdmin only).
class DeletedTab extends StatelessWidget {
  const DeletedTab({super.key});
  @override
  Widget build(BuildContext context) {
    final d = context.watch<FirmData>();
    return Scaffold(
      appBar: const AppHeader(title: 'Deletion log'),
      body: d.deletionLogs.isEmpty
          ? const EmptyState(icon: PhosphorIconsRegular.clockCounterClockwise, text: 'No deletions logged.')
          : ListView.separated(
              padding: const EdgeInsets.fromLTRB(14, 10, 14, 24),
              itemCount: d.deletionLogs.length,
              separatorBuilder: (_, _) => const SizedBox(height: 9),
              itemBuilder: (context, i) {
                final log = d.deletionLogs[i];
                return ScListRow(
                  title: '${log['rmaCode'] ?? ''}',
                  sub: '${log['requesterName'] ?? ''}',
                  tag: const SizedBox.shrink(),
                  icon: PhosphorIconsRegular.trash,
                  meta: 'Deleted by ${log['deletedBy'] ?? '—'} · ${formatDate(log['deletedAt'])}',
                );
              },
            ),
    );
  }
}
