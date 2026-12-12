import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../../core/alerts.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';

/// "5m ago", "2h ago", "3d ago", then the date.
String timeAgo(DateTime t, {DateTime? now}) {
  final diff = (now ?? DateTime.now()).difference(t);
  if (diff.inMinutes < 1) return 'just now';
  if (diff.inMinutes < 60) return '${diff.inMinutes}m ago';
  if (diff.inHours < 24) return '${diff.inHours}h ago';
  if (diff.inDays < 7) return '${diff.inDays}d ago';
  return DateFormat('d MMM').format(t.toLocal());
}

IconData _iconFor(AlertKind k) {
  switch (k) {
    case AlertKind.rma:
      return PhosphorIconsRegular.arrowsClockwise;
    case AlertKind.onsite:
      return PhosphorIconsRegular.wrench;
    case AlertKind.challan:
      return PhosphorIconsRegular.package;
    case AlertKind.inquiry:
      return PhosphorIconsRegular.tray;
    case AlertKind.system:
      return PhosphorIconsRegular.receipt;
    case AlertKind.directStockBill:
      return PhosphorIconsRegular.fileText;
  }
}

/// The alerts inbox. Used as a bottom-nav tab ([showBack] false) and as a pushed
/// screen from a header bell. [onOpen] lets the role decide where an alert goes
/// when tapped (e.g. open the RMA it's about).
class AlertsScreen extends StatelessWidget {
  const AlertsScreen({super.key, this.showBack = true, this.onOpen});
  final bool showBack;
  final Future<void> Function(BuildContext context, AppAlert alert)? onOpen;

  @override
  Widget build(BuildContext context) {
    final store = context.watch<AlertsStore>();
    final alerts = store.alerts;
    return Scaffold(
      appBar: AppHeader(
        title: 'Alerts',
        subtitle: store.unread > 0 ? '${store.unread} unread' : 'All caught up',
        showBack: showBack,
        actions: [if (store.unread > 0) ScIconButton(icon: PhosphorIconsRegular.checks, onTap: store.markAllRead)],
      ),
      body: RefreshIndicator(
        onRefresh: () => Future.wait([store.refresh(announce: false), store.refreshUsage()]),
        child: alerts.isEmpty
            ? ListView(children: [EmptyState(icon: PhosphorIconsRegular.bellSimple, text: store.loadedOnce ? 'No alerts yet.\nYou\'ll see updates that concern you here.' : 'Loading…', padding: const EdgeInsets.symmetric(vertical: 70))])
            : ListView.separated(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.fromLTRB(14, 2, 14, 24),
                itemCount: alerts.length + (store.hasMore ? 1 : 0),
                separatorBuilder: (_, _) => const SizedBox(height: 8),
                itemBuilder: (context, i) => i == alerts.length
                    ? Center(child: TextButton(onPressed: store.loading ? null : store.loadMore, child: Text(store.loading ? 'Loading…' : 'Show earlier')))
                    : _AlertRow(alert: alerts[i], onOpen: onOpen),
              ),
      ),
    );
  }
}

class _AlertRow extends StatelessWidget {
  const _AlertRow({required this.alert, required this.onOpen});
  final AppAlert alert;
  final Future<void> Function(BuildContext, AppAlert)? onOpen;

  @override
  Widget build(BuildContext context) {
    final store = context.read<AlertsStore>();
    final unread = !alert.read;
    return Material(
      color: AppColors.surface,
      borderRadius: BorderRadius.circular(AppRadius.md),
      child: InkWell(
        borderRadius: BorderRadius.circular(AppRadius.md),
        onTap: () async {
          await store.markRead(alert);
          if (context.mounted) await onOpen?.call(context, alert);
        },
        child: Container(
          padding: const EdgeInsets.all(13),
          decoration: BoxDecoration(borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: unread ? AppColors.accent700 : AppColors.neutral800)),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Padding(padding: const EdgeInsets.only(top: 1), child: Icon(_iconFor(alert.kind), size: 19, color: unread ? AppColors.accent : AppColors.textMuted(0.4))),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(alert.title, style: TextStyle(fontSize: 13.5, fontWeight: unread ? FontWeight.w500 : FontWeight.w400, color: unread ? AppColors.text : AppColors.textMuted(0.7))),
                    if (alert.sub.isNotEmpty) ...[
                      const SizedBox(height: 3),
                      Text(alert.sub, maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5))),
                    ],
                    const SizedBox(height: 6),
                    Text(timeAgo(alert.at), style: TextStyle(fontSize: 10.5, color: AppColors.textMuted(0.38))),
                  ],
                ),
              ),
              if (unread) const ScTag('New', bg: AppColors.accent800, fg: AppColors.accent100, small: true),
            ],
          ),
        ),
      ),
    );
  }
}

/// Header bell with the unread count; opens the Alerts screen.
class AlertsBell extends StatelessWidget {
  const AlertsBell({super.key, this.onOpen});
  final Future<void> Function(BuildContext context, AppAlert alert)? onOpen;

  @override
  Widget build(BuildContext context) {
    final unread = context.watch<AlertsStore>().unread;
    return ScIconButton(
      icon: PhosphorIconsRegular.bell,
      badge: unread > 0 ? '$unread' : null,
      onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => AlertsScreen(onOpen: onOpen))),
    );
  }
}
