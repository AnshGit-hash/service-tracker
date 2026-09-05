import 'package:flutter/material.dart';

import '../theme/ph_icons.dart';
import '../widgets/common.dart';
import '../widgets/sheet_scaffold.dart';

/// Generic "send OTP, then verify + close with notes" sheet — used for
/// on-site job closure (`POST /api/on-site/requests/{id}/close`). Distinct
/// from the RMA status-update sheet's inline OTP field because on-site
/// closure is a dedicated two-step flow with its own send-OTP endpoint.
Future<void> showOtpCloseSheet(
  BuildContext context, {
  required String phone,
  required Future<void> Function() onSendOtp,
  required Future<bool> Function(String otp, String resolutionSummary, num serviceCharge) onVerify,
}) {
  return showScSheet(
    context,
    title: 'Close job',
    subtitle: phone.isEmpty ? null : 'Customer $phone',
    child: StatefulBuilder(builder: (context, setState) {
      bool sent = false;
      bool sending = false;
      final otp = TextEditingController();
      final resolution = TextEditingController();
      final charge = TextEditingController(text: '0');
      return StatefulBuilder(builder: (context, setInner) {
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (!sent)
              ScButton(
                label: sending ? 'Sending…' : 'Send OTP to customer',
                icon: PhosphorIconsRegular.paperPlaneTilt,
                expand: true,
                onTap: sending
                    ? null
                    : () async {
                        setInner(() => sending = true);
                        try {
                          await onSendOtp();
                          setInner(() {
                            sent = true;
                            sending = false;
                          });
                        } catch (e) {
                          setInner(() => sending = false);
                        }
                      },
              )
            else ...[
              ScField(label: 'OTP', controller: otp),
              const SizedBox(height: 12),
              ScField(label: 'Resolution summary', controller: resolution, maxLines: 3),
              const SizedBox(height: 12),
              ScField(label: 'Charge (₹)', controller: charge),
              const SizedBox(height: 16),
              ScButton(
                label: 'Verify & close',
                expand: true,
                onTap: () async {
                  final ok = await onVerify(otp.text.trim(), resolution.text.trim(), num.tryParse(charge.text.trim()) ?? 0);
                  if (ok && context.mounted) Navigator.of(context).pop();
                },
              ),
            ],
          ],
        );
      });
    }),
  );
}
