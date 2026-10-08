import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import '../theme/app_theme.dart';
import '../widgets/common.dart';
import '../widgets/sheet_scaffold.dart';

const _kPaymentModes = ['Cash', 'UPI', 'Card', 'Bank transfer'];

/// OTP-gated handover/closure sheet: send OTP → 6-digit keypad entry →
/// optional payment mode → optional signature capture → verify & close.
Future<void> showOtpSheet(
  BuildContext context, {
  required String phone,
  required int itemCount,
  required void Function(String note) onVerified,
}) async {
  await showScSheet(
    context,
    title: 'Customer approval',
    subtitle: '$itemCount item${itemCount == 1 ? '' : 's'} · OTP to $phone',
    child: Builder(
      builder: (context) {
        bool sent = false;
        String code = '';
        String? mode;
        bool signed = false;
        return StatefulBuilder(builder: (context, setInner) {
          void tap(String d) {
            if (d == 'C') {
              code = '';
            } else if (d == '⌫') {
              if (code.isNotEmpty) code = code.substring(0, code.length - 1);
            } else if (code.length < 6) {
              code += d;
            }
            setInner(() {});
          }

          if (!sent) {
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                InfoBanner(icon: PhosphorIconsRegular.paperPlaneTilt, text: 'We\'ll text a 6-digit code to $phone to confirm the handover.'),
                const SizedBox(height: 16),
                ScButton(
                  label: 'Send OTP',
                  icon: PhosphorIconsRegular.paperPlaneTilt,
                  expand: true,
                  onTap: () => setInner(() => sent = true),
                ),
              ],
            );
          }

          return Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: List.generate(6, (i) {
                  final filled = i < code.length;
                  return Container(
                    width: 40,
                    height: 48,
                    margin: const EdgeInsets.symmetric(horizontal: 4),
                    decoration: BoxDecoration(
                      color: AppColors.bg,
                      borderRadius: BorderRadius.circular(AppRadius.sm),
                      border: Border.all(color: filled ? AppColors.accent : AppColors.neutral800),
                    ),
                    alignment: Alignment.center,
                    child: Text(filled ? code[i] : '', style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w600)),
                  );
                }),
              ),
              const SizedBox(height: 16),
              GridView.count(
                crossAxisCount: 3,
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                mainAxisSpacing: 8,
                crossAxisSpacing: 8,
                childAspectRatio: 1.6,
                children: ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'].map((d) {
                  return Material(
                    color: AppColors.bg,
                    borderRadius: BorderRadius.circular(AppRadius.md),
                    child: InkWell(
                      onTap: () => tap(d),
                      borderRadius: BorderRadius.circular(AppRadius.md),
                      child: Container(
                        decoration: BoxDecoration(borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.neutral800)),
                        alignment: Alignment.center,
                        child: Text(d, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w500)),
                      ),
                    ),
                  );
                }).toList(),
              ),
              const SizedBox(height: 18),
              const SectionLabel('Payment mode'),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: _kPaymentModes.map((m) {
                  final sel = mode == m;
                  return Material(
                    color: Colors.transparent,
                    child: InkWell(
                      onTap: () => setInner(() => mode = m),
                      borderRadius: BorderRadius.circular(20),
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 7),
                        decoration: BoxDecoration(border: Border.all(color: sel ? AppColors.accent : AppColors.divider), borderRadius: BorderRadius.circular(20)),
                        child: Text(m, style: TextStyle(fontSize: 12, color: sel ? AppColors.accent : AppColors.text, fontWeight: FontWeight.w500)),
                      ),
                    ),
                  );
                }).toList(),
              ),
              const SizedBox(height: 16),
              Material(
                color: Colors.transparent,
                child: InkWell(
                  onTap: () => setInner(() => signed = !signed),
                  borderRadius: BorderRadius.circular(AppRadius.md),
                  child: Container(
                    height: 64,
                    decoration: BoxDecoration(border: Border.all(color: signed ? AppColors.accent : AppColors.neutral800), borderRadius: BorderRadius.circular(AppRadius.md)),
                    alignment: Alignment.center,
                    child: signed
                        ? const Icon(PhosphorIconsRegular.signature, size: 26, color: AppColors.accent)
                        : Row(
                            mainAxisAlignment: MainAxisAlignment.center,
                            children: [
                              Icon(PhosphorIconsRegular.signature, size: 18, color: AppColors.textMuted(0.5)),
                              const SizedBox(width: 8),
                              Text('Tap to capture signature', style: TextStyle(fontSize: 12.5, color: AppColors.textMuted(0.5))),
                            ],
                          ),
                  ),
                ),
              ),
              const SizedBox(height: 18),
              ScButton(
                label: 'Verify & close handover',
                expand: true,
                onTap: code.length == 6
                    ? () {
                        Navigator.of(context).pop();
                        final parts = <String>['Delivered — OTP $code verified'];
                        if (mode != null) parts.add('$mode collected');
                        if (signed) parts.add('signature captured');
                        onVerified(parts.join(', '));
                      }
                    : null,
              ),
            ],
          );
        });
      },
    ),
  );
}
