import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../core/helpers.dart';
import '../core/session.dart';
import '../theme/app_theme.dart';
import '../theme/ph_icons.dart';
import '../widgets/common.dart';
import 'shared/sign_out.dart';

/// Placeholder home for a role whose dedicated dashboard hasn't been
/// rebuilt yet — still a real, working screen (shows the signed-in
/// account, profile edit, sign out) so every role can be tested against
/// the live API today, not a dead end.
class ComingSoonScreen extends StatelessWidget {
  const ComingSoonScreen({super.key, this.subtitleOverride});
  final String? subtitleOverride;

  @override
  Widget build(BuildContext context) {
    final session = context.watch<AppSession>();
    final user = session.user!;

    return Scaffold(
      appBar: AppHeader(title: roleLabel(user.role), subtitle: user.firmName ?? user.name, showBack: false),
      body: Padding(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 16),
              decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(12), border: Border.all(color: AppColors.neutral800)),
              child: Row(
                children: [
                  Container(
                    width: 48,
                    height: 48,
                    decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: AppColors.accent, width: 1.5)),
                    alignment: Alignment.center,
                    child: Text(_initials(user.name), style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w500, color: AppColors.accent400)),
                  ),
                  const SizedBox(width: 13),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(user.name, style: const TextStyle(fontSize: 15.5, fontWeight: FontWeight.w500)),
                        const SizedBox(height: 3),
                        Text(user.email ?? user.phone ?? '', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5))),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 18),
            InfoBanner(
              icon: PhosphorIconsRegular.clockCountdown,
              text: subtitleOverride ?? "This role's dashboard is being rebuilt with the new design and isn't ready yet.",
            ),
            const Spacer(),
            ScButton(label: 'Sign out', icon: PhosphorIconsRegular.signOut, kind: ScButtonKind.secondary, expand: true, onTap: () => confirmSignOut(context, session)),
          ],
        ),
      ),
    );
  }

  String _initials(String name) {
    final parts = name.trim().split(RegExp(r'\s+'));
    if (parts.isEmpty || parts.first.isEmpty) return '?';
    if (parts.length == 1) return parts.first.substring(0, 1).toUpperCase();
    return (parts.first.substring(0, 1) + parts.last.substring(0, 1)).toUpperCase();
  }
}
