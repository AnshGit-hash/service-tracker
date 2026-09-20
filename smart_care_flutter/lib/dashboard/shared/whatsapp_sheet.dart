import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../core/helpers.dart';
import '../../core/whatsapp.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/sheet_scaffold.dart';

/// Shows the message that will be sent and offers to send it. [sendViaServer]
/// (firm roles only) has SmartCare send WhatsApp's approved template to the
/// customer's number itself; "Open in WhatsApp" hands the same text to the
/// user's own WhatsApp instead.
Future<void> showWhatsAppSheet(
  BuildContext context, {
  required String title,
  required String message,
  String? phone,
  Future<void> Function()? sendViaServer,
}) {
  final hasNumber = whatsappNumber(phone) != null;
  return showScSheet(
    context,
    title: title,
    subtitle: hasNumber ? 'To ${whatsappNumber(phone)!.replaceFirst('91', '+91 ')}' : 'Choose who to send it to in WhatsApp',
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          width: double.infinity,
          padding: const EdgeInsets.all(13),
          decoration: BoxDecoration(color: AppColors.bg, borderRadius: BorderRadius.circular(10), border: Border.all(color: AppColors.neutral800)),
          child: Text(message, style: TextStyle(fontSize: 12.5, height: 1.5, color: AppColors.textMuted(0.75))),
        ),
        const SizedBox(height: 14),
        ScButton(
          label: 'Open in WhatsApp',
          icon: PhosphorIconsRegular.chatCircleDots,
          expand: true,
          onTap: () async {
            final ok = await openWhatsApp(phone: phone, text: message);
            if (!context.mounted) return;
            if (ok) {
              Navigator.of(context).pop();
            } else {
              showSnack(context, "Couldn't open WhatsApp. Is it installed on this phone?", error: true);
            }
          },
        ),
        if (sendViaServer != null) ...[
          const SizedBox(height: 9),
          ScButton(
            label: 'Send from SmartCare',
            icon: PhosphorIconsRegular.paperPlaneTilt,
            kind: ScButtonKind.secondary,
            expand: true,
            onTap: () async {
              Navigator.of(context).pop();
              await sendViaServer();
            },
          ),
          const SizedBox(height: 6),
          Text('SmartCare sends its approved WhatsApp message to the customer\'s number. The text above is what "Open in WhatsApp" sends.', style: TextStyle(fontSize: 10.5, height: 1.4, color: AppColors.textMuted(0.4))),
        ],
        const SizedBox(height: 9),
        ScButton(
          label: 'Copy message',
          icon: PhosphorIconsRegular.copy,
          kind: ScButtonKind.secondary,
          expand: true,
          onTap: () async {
            await Clipboard.setData(ClipboardData(text: message));
            if (context.mounted) {
              Navigator.of(context).pop();
              showSnack(context, 'Message copied.');
            }
          },
        ),
      ],
    ),
  );
}
