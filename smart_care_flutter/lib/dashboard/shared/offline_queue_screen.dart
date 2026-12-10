import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../../core/offline_queue.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';

/// Everything that's waiting to reach the server: updates made without a
/// connection, and any the server rejected when they were replayed.
class OfflineQueueScreen extends StatelessWidget {
  const OfflineQueueScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final q = context.watch<OfflineQueue>();
    final subtitle = q.count == 0 ? 'Everything is synced' : '${q.pendingCount} waiting${q.failedCount > 0 ? ' · ${q.failedCount} need attention' : ''}';
    return Scaffold(
      appBar: AppHeader(title: 'Offline queue', subtitle: subtitle),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 2, 18, 24),
        children: [
          const InfoBanner(
            icon: PhosphorIconsRegular.cloudArrowUp,
            text: 'Updates you make without a connection are saved on this phone and sent, in order, as soon as you\'re back online. Closing a job with the customer\'s OTP always needs a connection.',
          ),
          const SizedBox(height: 16),
          if (q.items.isEmpty)
            const EmptyState(icon: PhosphorIconsRegular.cloudCheck, text: 'Nothing waiting. Every change is on the server.', padding: EdgeInsets.symmetric(vertical: 40))
          else
            for (final a in q.items) ...[_ActionRow(action: a), const SizedBox(height: 8)],
          const SizedBox(height: 10),
          if (q.staleHeldCount > 0) ...[
            ScButton(
              label: 'Send all held updates (${q.staleHeldCount})',
              kind: ScButtonKind.secondary,
              expand: true,
              onTap: q.syncing ? null : q.sendAllHeld,
            ),
            const SizedBox(height: 9),
          ],
          ScButton(
            label: q.syncing ? 'Syncing…' : 'Sync now',
            icon: PhosphorIconsRegular.arrowsClockwise,
            expand: true,
            onTap: q.syncing || q.pendingCount == 0 ? null : () => q.sync(force: true),
          ),
        ],
      ),
    );
  }
}

class _ActionRow extends StatelessWidget {
  const _ActionRow({required this.action});
  final QueuedAction action;

  @override
  Widget build(BuildContext context) {
    final q = context.read<OfflineQueue>();
    final failed = action.state == QueuedState.failed;
    final stale = q.isStaleHeld(action);
    return Container(
      padding: const EdgeInsets.fromLTRB(13, 12, 13, 12),
      decoration: BoxDecoration(
        color: failed ? AppColors.dangerGround : null,
        borderRadius: BorderRadius.circular(AppRadius.md),
        border: Border.all(color: failed ? AppColors.dangerLine : AppColors.neutral800),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Icon(failed ? PhosphorIconsRegular.warningCircle : PhosphorIconsRegular.clockCountdown, size: 17, color: failed ? AppColors.dangerText : AppColors.accent400),
            const SizedBox(width: 11),
            Expanded(child: Text(action.label, style: TextStyle(fontSize: 13, color: failed ? AppColors.dangerFg : AppColors.text))),
          ]),
          const SizedBox(height: 4),
          Padding(
            padding: const EdgeInsets.only(left: 28),
            child: Text(
              failed
                  ? (action.error ?? 'The server could not apply this update.')
                  : stale
                      ? 'Saved ${DateFormat('d MMM, HH:mm').format(action.createdAt.toLocal())} · held while access was view-only. It is old, so it was not sent automatically. Send it or discard it.'
                      : 'Saved ${DateFormat('d MMM, HH:mm').format(action.createdAt.toLocal())}${action.attempts > 0 ? ' · server busy, retrying automatically' : ''}',
              style: TextStyle(fontSize: 10.5, color: failed ? AppColors.dangerFg.withValues(alpha: 0.8) : AppColors.textMuted(0.4)),
            ),
          ),
          if (stale) ...[
            const SizedBox(height: 10),
            Row(children: [
              Expanded(child: ScButton(label: 'Send', kind: ScButtonKind.secondary, dense: true, expand: true, onTap: () => q.sendHeld(action.id))),
              const SizedBox(width: 8),
              Expanded(child: ScButton(label: 'Discard', kind: ScButtonKind.danger, dense: true, expand: true, onTap: () => q.discard(action.id))),
            ]),
          ],
          if (failed) ...[
            const SizedBox(height: 10),
            Row(children: [
              Expanded(child: ScButton(label: 'Try again', kind: ScButtonKind.secondary, dense: true, expand: true, onTap: () => q.retry(action.id))),
              const SizedBox(width: 8),
              Expanded(child: ScButton(label: 'Discard', kind: ScButtonKind.danger, dense: true, expand: true, onTap: () => q.discard(action.id))),
            ]),
          ],
        ],
      ),
    );
  }
}
