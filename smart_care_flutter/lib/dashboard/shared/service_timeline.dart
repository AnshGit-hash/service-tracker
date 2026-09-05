import 'package:flutter/material.dart';

import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';

const _kFlowOrder = ['in_for_service', 'gone_for_service', 'in_house_repair', 'back_from_service', 'closed'];
const _kFlowLabels = ['Logged', 'At centre', 'Repair', 'Ready', 'Delivered'];
const _kFlowIcons = [
  PhosphorIconsRegular.fileText,
  PhosphorIconsRegular.truck,
  PhosphorIconsRegular.wrench,
  PhosphorIconsRegular.package,
  PhosphorIconsRegular.checkCircle,
];

/// The 5-step RMA progress stepper, or a single terminal-state banner for
/// `rejected_for_service` / `same_day_replacement` — reused by both the
/// public track screen and the customer dashboard (see
/// CURRENT_ARCHITECTURE.md §2).
class ServiceTimeline extends StatelessWidget {
  const ServiceTimeline({super.key, required this.status});
  final String status;

  @override
  Widget build(BuildContext context) {
    if (status == 'rejected_for_service') {
      return Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
        decoration: BoxDecoration(color: AppColors.dangerGround, borderRadius: BorderRadius.circular(AppRadius.md), border: Border.all(color: AppColors.dangerLine)),
        child: Row(
          children: [
            const Icon(PhosphorIconsRegular.xCircle, size: 16, color: AppColors.dangerText),
            const SizedBox(width: 8),
            const Text('Request rejected', style: TextStyle(fontSize: 12.5, color: AppColors.dangerFg, fontWeight: FontWeight.w500)),
          ],
        ),
      );
    }
    if (status == 'same_day_replacement') {
      return Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
        decoration: BoxDecoration(color: AppColors.accent800, borderRadius: BorderRadius.circular(AppRadius.md)),
        child: const Row(
          children: [
            Icon(PhosphorIconsRegular.arrowsClockwise, size: 16, color: AppColors.accent100),
            SizedBox(width: 8),
            Text('Replacement issued', style: TextStyle(fontSize: 12.5, color: AppColors.accent100, fontWeight: FontWeight.w500)),
          ],
        ),
      );
    }
    final idx = _kFlowOrder.indexOf(status);
    return FlowStepper(labels: _kFlowLabels, icons: _kFlowIcons, currentIndex: idx.clamp(0, 4));
  }
}
