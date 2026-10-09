import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import '../theme/app_theme.dart';

/// The six roles the app can be signed in as.
enum AppRole { customer, employee, engineer, serviceCenter, firmAdmin, masterAdmin }

extension AppRoleX on AppRole {
  String get label => switch (this) {
        AppRole.customer => 'Customer',
        AppRole.employee => 'Front desk',
        AppRole.engineer => 'Engineer',
        AppRole.serviceCenter => 'Service centre',
        AppRole.firmAdmin => 'Firm admin',
        AppRole.masterAdmin => 'Master admin',
      };
}

/// Shared status enum used by both RMAs and individual serialized units.
enum RmaStatus {
  inForService,
  goneForService,
  inHouseRepair,
  backFromService,
  sameDayReplacement,
  rejectedForService,
  closed,
}

/// The 5-step main progress flow. Side branches (`rejectedForService`,
/// `sameDayReplacement`) are shown as a badge, not on the stepper.
const List<RmaStatus> kRmaFlow = [
  RmaStatus.inForService,
  RmaStatus.goneForService,
  RmaStatus.inHouseRepair,
  RmaStatus.backFromService,
  RmaStatus.closed,
];

extension RmaStatusX on RmaStatus {
  String get label => switch (this) {
        RmaStatus.inForService => 'In for service',
        RmaStatus.goneForService => 'At service centre',
        RmaStatus.inHouseRepair => 'Under repair',
        RmaStatus.backFromService => 'Ready for pickup',
        RmaStatus.sameDayReplacement => 'Replaced',
        RmaStatus.rejectedForService => 'Rejected',
        RmaStatus.closed => 'Delivered',
      };

  IconData get icon => switch (this) {
        RmaStatus.inForService => PhosphorIconsRegular.fileText,
        RmaStatus.goneForService => PhosphorIconsRegular.truck,
        RmaStatus.inHouseRepair => PhosphorIconsRegular.wrench,
        RmaStatus.backFromService => PhosphorIconsRegular.package,
        RmaStatus.sameDayReplacement => PhosphorIconsRegular.arrowsLeftRight,
        RmaStatus.rejectedForService => PhosphorIconsRegular.xCircle,
        RmaStatus.closed => PhosphorIconsRegular.checkCircle,
      };

  Color get fg => this == RmaStatus.rejectedForService
      ? AppColors.dangerText
      : this == RmaStatus.closed
          ? AppColors.accent100
          : AppColors.accent100;

  Color get bg => this == RmaStatus.rejectedForService ? AppColors.dangerGround : AppColors.accent800;

  int get flowIndex {
    final i = kRmaFlow.indexOf(this);
    return i == -1 ? 0 : i;
  }
}

enum JobStatus { unassigned, assigned, reached, inProgress, escalated, closed }

const List<JobStatus> kJobFlow = [
  JobStatus.assigned,
  JobStatus.reached,
  JobStatus.inProgress,
  JobStatus.closed,
];

extension JobStatusX on JobStatus {
  String get label => switch (this) {
        JobStatus.unassigned => 'Unassigned',
        JobStatus.assigned => 'Assigned',
        JobStatus.reached => 'Reached site',
        JobStatus.inProgress => 'In progress',
        JobStatus.escalated => 'Escalated',
        JobStatus.closed => 'Closed',
      };

  IconData get icon => switch (this) {
        JobStatus.unassigned => PhosphorIconsRegular.question,
        JobStatus.assigned => PhosphorIconsRegular.clipboardText,
        JobStatus.reached => PhosphorIconsRegular.mapPin,
        JobStatus.inProgress => PhosphorIconsRegular.wrench,
        JobStatus.escalated => PhosphorIconsRegular.warningOctagon,
        JobStatus.closed => PhosphorIconsRegular.checkCircle,
      };

  bool get isDanger => this == JobStatus.escalated;
}

enum JobPriority { high, medium, low }

extension JobPriorityX on JobPriority {
  String get label => switch (this) {
        JobPriority.high => 'High priority',
        JobPriority.medium => 'Medium priority',
        JobPriority.low => 'Low priority',
      };
  Color get color => switch (this) {
        JobPriority.high => AppColors.dangerText,
        JobPriority.medium => AppColors.warning,
        JobPriority.low => AppColors.textMuted(0.55),
      };
}

enum ChallanDirection { outward, inward }

enum ChallanStatus { sent, received, awaitingReceipt }

extension ChallanStatusX on ChallanStatus {
  String get label => switch (this) {
        ChallanStatus.sent => 'In transit',
        ChallanStatus.received => 'Received',
        ChallanStatus.awaitingReceipt => 'To receive',
      };
}

enum AlertKind { status, challan, billing, onsite }

extension AlertKindX on AlertKind {
  IconData get icon => switch (this) {
        AlertKind.status => PhosphorIconsRegular.arrowsClockwise,
        AlertKind.challan => PhosphorIconsRegular.truck,
        AlertKind.billing => PhosphorIconsRegular.receipt,
        AlertKind.onsite => PhosphorIconsRegular.wrench,
      };
}

enum FirmTier { advanced, basic }

extension FirmTierX on FirmTier {
  String get label => this == FirmTier.advanced ? 'Advanced plan' : 'Basic plan';
  int get limit => this == FirmTier.advanced ? 200 : 50;
}

enum FirmStatus { active, grace }

enum InquiryStatus { pending, contacted }

enum PaymentStatus { paid, pending }

enum PreRmaStatus { approved, pending }
