import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/entitlements.dart';
import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import 'sign_out.dart';

/// The neutral banner for the firm's access state: a reminder while access is
/// ending, and a persistent view-only notice. No plan, price, date or purchase
/// wording (App Store guideline 3.1.1). Shows nothing while access is active.
class AccessBanner extends StatelessWidget {
  const AccessBanner({super.key});

  @override
  Widget build(BuildContext context) {
    final notice = context.watch<AppSession>().accessNotice;
    if (notice == null || notice.state == AccessState.blocked) return const SizedBox.shrink();
    final readOnly = notice.state == AccessState.readOnly;
    final color = readOnly ? AppColors.dangerText : AppColors.neutral100;
    return Semantics(
      container: true,
      liveRegion: true,
      label: '${notice.title}. ${notice.message}',
      child: Container(
        margin: const EdgeInsets.fromLTRB(14, 6, 14, 4),
        padding: const EdgeInsets.fromLTRB(12, 9, 12, 9),
        decoration: BoxDecoration(
          color: readOnly ? AppColors.dangerGround : AppColors.surface,
          borderRadius: BorderRadius.circular(AppRadius.md),
          border: Border.all(color: readOnly ? AppColors.dangerLine : AppColors.neutral800),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(readOnly ? PhosphorIconsRegular.lock : PhosphorIconsRegular.warning, size: 18, color: color),
            const SizedBox(width: 9),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(notice.title, style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: readOnly ? AppColors.dangerFg : AppColors.text)),
                  const SizedBox(height: 2),
                  Text(notice.message, style: TextStyle(fontSize: 11.5, height: 1.4, color: readOnly ? AppColors.dangerFg.withValues(alpha: 0.85) : AppColors.textMuted(0.7))),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Shown instead of the dashboard when the signed-in firm's access has ended
/// (DESIGN 5.8 item 7). "Try again" re-reads the state, so renewal shows at once.
class BlockedAccessScreen extends StatelessWidget {
  const BlockedAccessScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final session = context.read<AppSession>();
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(PhosphorIconsRegular.lockKey, size: 44, color: AppColors.dangerText),
                const SizedBox(height: 16),
                const Text(EntitlementMessages.blockedTitle, textAlign: TextAlign.center, style: TextStyle(fontSize: 20, fontWeight: FontWeight.w600)),
                const SizedBox(height: 10),
                Text(EntitlementMessages.blocked, textAlign: TextAlign.center, style: TextStyle(fontSize: 14, height: 1.5, color: AppColors.textMuted(0.75))),
                const SizedBox(height: 24),
                ScButton(label: 'Try again', expand: true, onTap: session.refreshEntitlements),
                const SizedBox(height: 10),
                ScButton(label: 'Sign out', kind: ScButtonKind.secondary, expand: true, onTap: () => confirmSignOut(context, session)),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// True while create and edit actions must be disabled (view-only or ended access).
bool writeBlocked(BuildContext context) => context.watch<AppSession>().writesHeld;

/// For an `onPressed`/`onTap`: runs [action], or explains why it can't when the
/// firm is view-only. Buttons stay visible and say why (DESIGN decision D2).
VoidCallback guardWrite(BuildContext context, VoidCallback action) {
  final session = context.read<AppSession>();
  if (!session.writesHeld) return action;
  return () => session.showToast(EntitlementMessages.readOnlyAction, error: true);
}

/// A [FloatingActionButton] for a create action. While the firm is view-only it
/// stays on screen, greyed, and explains why when tapped (never hidden).
class WriteFab extends StatelessWidget {
  const WriteFab({super.key, required this.onPressed, required this.child});
  final VoidCallback onPressed;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final session = context.watch<AppSession>();
    final held = session.writesHeld;
    return FloatingActionButton(
      onPressed: held ? () => session.showToast(EntitlementMessages.readOnlyAction, error: true) : onPressed,
      backgroundColor: held ? AppColors.neutral700 : null,
      foregroundColor: held ? AppColors.neutral500 : null,
      tooltip: held ? 'View only' : null,
      child: child,
    );
  }
}
