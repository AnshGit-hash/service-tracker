import 'package:flutter/material.dart';
import '../models/enums.dart';
import '../widgets/common.dart';
import '../widgets/sheet_scaffold.dart';

/// Batch status-update sheet reached from the RMA detail's "Update items"
/// action. The set of options differs for the service-centre role (they can
/// only push statuses relevant to their side of the workflow).
Future<void> showStatusSheet(
  BuildContext context, {
  required int selectedCount,
  required bool isServiceCentre,
  required void Function(RmaStatus status, String note) onApply,
  required String phone,
  required VoidCallback onOtpFlow,
}) async {
  final options = isServiceCentre
      ? const [RmaStatus.inHouseRepair, RmaStatus.backFromService, RmaStatus.sameDayReplacement, RmaStatus.rejectedForService]
      : const [RmaStatus.goneForService, RmaStatus.inHouseRepair, RmaStatus.backFromService, RmaStatus.sameDayReplacement, RmaStatus.rejectedForService, RmaStatus.closed];

  RmaStatus? picked;
  final noteCtl = TextEditingController();

  await showScSheet(
    context,
    title: 'Batch status update',
    subtitle: '$selectedCount item${selectedCount == 1 ? '' : 's'} selected',
    child: StatefulBuilder(
      builder: (context, setState) {
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            ...options.map((o) => Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: RadioRow(
                    label: o == RmaStatus.closed ? 'Hand over & close' : o.label,
                    selected: picked == o,
                    onTap: () => setState(() => picked = o),
                  ),
                )),
            const SizedBox(height: 6),
            ScField(label: 'Note (optional)', controller: noteCtl, hint: 'e.g. Sensor board replaced', maxLines: 3),
            const SizedBox(height: 16),
            ScButton(
              label: 'Apply',
              expand: true,
              onTap: picked == null
                  ? null
                  : () {
                      Navigator.of(context).pop();
                      if (picked == RmaStatus.closed) {
                        onOtpFlow();
                      } else {
                        onApply(picked!, noteCtl.text.trim().isEmpty ? '${picked!.label} — updated by staff' : noteCtl.text.trim());
                      }
                    },
            ),
          ],
        );
      },
    ),
  );
}
