import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/alerts.dart';
import '../../core/helpers.dart';
import '../shared/onsite_detail_screen.dart';
import 'firm_data.dart';
import 'request_detail_screen.dart';

/// Where tapping an alert goes for the firm admin / employee: the RMA or the
/// on-site ticket it's about.
Future<void> openFirmAlert(BuildContext context, FirmData d, AppAlert a) async {
  final ref = a.ref;
  if (ref == null) return;
  final nav = Navigator.of(context);

  if (a.kind == AlertKind.rma) {
    // A service center's manager has no RMA module.
    if (d.branchMode) return;
    if (!d.serviceRequests.any((r) => recordId(r) == ref)) await d.reload(['requests']); // it may be brand new
    if (!nav.mounted) return;
    await nav.push(
      MaterialPageRoute(
        builder: (_) => ChangeNotifierProvider.value(
          value: d,
          child: RequestDetailScreen(id: ref),
        ),
      ),
    );
  } else if (a.kind == AlertKind.onsite) {
    // `ref` is a request id, or a ticket number on notifications from before per-user delivery.
    Map<String, dynamic>? find() => d.onSiteRequests.where((j) => recordId(j) == ref || '${j['ticketId']}'.toUpperCase() == ref.toUpperCase()).firstOrNull;
    var job = find();
    if (job == null) {
      await d.reload(['onSite', 'engineers']);
      job = find();
    }
    if (job == null || !nav.mounted) return;
    final opened = job;
    final changed = await nav.push<bool>(
      MaterialPageRoute(
        builder: (_) => OnsiteDetailScreen(job: opened, engineers: d.engineers, centers: d.branches),
      ),
    );
    if (changed == true) d.reload(['onSite', 'engineers']);
  }
}
