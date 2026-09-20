import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/alerts.dart';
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
    await nav.push(MaterialPageRoute(builder: (_) => ChangeNotifierProvider.value(value: d, child: RequestDetailScreen(id: ref))));
  } else if (a.kind == AlertKind.onsite) {
    // `ref` is a job id, or a ticket number when it came from a server message.
    final job = d.onSiteRequests.where((j) => '${j['id'] ?? j['_id']}' == ref || '${j['ticketId']}'.toUpperCase() == ref.toUpperCase()).firstOrNull;
    if (job == null) return;
    final changed = await nav.push<bool>(MaterialPageRoute(builder: (_) => OnsiteDetailScreen(job: job, engineers: d.engineers)));
    if (changed == true) d.reload(['onSite', 'engineers']);
  }
}
