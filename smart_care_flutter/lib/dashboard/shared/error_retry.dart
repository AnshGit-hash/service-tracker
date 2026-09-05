import 'package:flutter/material.dart';

import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';

class ErrorRetry extends StatelessWidget {
  const ErrorRetry({super.key, required this.message, required this.onRetry});
  final String message;
  final Future<void> Function() onRetry;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.all(24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(PhosphorIconsRegular.warningCircle, size: 30, color: AppColors.dangerText),
          const SizedBox(height: 12),
          Text(message, textAlign: TextAlign.center, style: TextStyle(fontSize: 12.5, color: AppColors.textMuted(0.6))),
          const SizedBox(height: 14),
          ScButton(label: 'Retry', onTap: () => onRetry()),
        ],
      ),
    );
  }
}
