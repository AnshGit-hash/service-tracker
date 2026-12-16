import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/helpers.dart';
import '../../core/offline_queue.dart';
import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import 'delete_account_sheet.dart';
import 'edit_profile_sheet.dart';
import 'offline_queue_screen.dart';
import 'sign_out.dart';

/// The design's Profile screen, shared by every role: an avatar card, the
/// account facts, optional role-specific [top] content and [menu] rows, then
/// Edit profile and Sign out.
class ProfileScreen extends StatelessWidget {
  const ProfileScreen({super.key, this.showBack = false, this.top = const [], this.menu = const []});
  final bool showBack;

  /// Extra content shown between the facts and the menu (e.g. an overview).
  final List<Widget> top;

  /// Role-specific menu rows shown above Edit profile / Sign out.
  final List<Widget> menu;

  @override
  Widget build(BuildContext context) {
    final session = context.watch<AppSession>();
    final user = session.user;
    if (user == null) return const Scaffold(body: SizedBox.shrink()); // signing out
    final role = roleLabel(user.role);
    final sub = [role, if ((user.firmName ?? '').isNotEmpty) user.firmName!].join(' · ');

    return Scaffold(
      appBar: AppHeader(title: 'Profile', subtitle: sub, showBack: showBack),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 2, 18, 24),
        children: [
          if (session.serverLicenseProblem) ...[
            const InfoBanner(icon: PhosphorIconsRegular.warningCircle, text: "This company's server has a license problem. Contact your administrator."),
            const SizedBox(height: 12),
          ],
          if (user.masterOverride) ...[
            InfoBanner(
              icon: PhosphorIconsRegular.shieldCheck,
              text: 'Signed in with master override${user.impersonatedByName != null ? ' by ${user.impersonatedByName}' : ''}.',
            ),
            const SizedBox(height: 12),
          ],
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 16),
            decoration: BoxDecoration(color: AppColors.surface, borderRadius: BorderRadius.circular(12), border: Border.all(color: AppColors.neutral800)),
            child: Row(
              children: [
                Container(
                  width: 52,
                  height: 52,
                  decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: AppColors.accent, width: 1.5)),
                  alignment: Alignment.center,
                  child: Text(initialsOf(user.name), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w500, color: AppColors.accent400)),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(user.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w500, letterSpacing: -0.1)),
                      const SizedBox(height: 3),
                      Text(sub, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5))),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          FactCard(rows: [
            FactRow(k: 'Role', v: role, width: 96),
            if ((user.firmName ?? '').isNotEmpty) FactRow(k: 'Firm', v: user.firmName!, width: 96),
            if (session.server != null) FactRow(k: 'Server', v: session.server!.host, width: 96),
            FactRow(k: 'Email', v: user.email ?? '—', width: 96),
            FactRow(k: 'Phone', v: user.phone ?? '—', width: 96),
          ]),
          ...top,
          const SizedBox(height: 18),
          for (final m in menu) ...[m, const SizedBox(height: 7)],
          MenuRow(
            icon: PhosphorIconsRegular.cloudArrowUp,
            label: 'Offline queue',
            sub: context.watch<OfflineQueue>().count == 0 ? 'Everything is synced' : '${context.watch<OfflineQueue>().count} waiting to sync',
            filled: false,
            onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const OfflineQueueScreen())),
          ),
          const SizedBox(height: 7),
          MenuRow(
            icon: PhosphorIconsRegular.userGear,
            label: 'Edit profile',
            sub: 'Name, email, phone, password',
            filled: false,
            onTap: () => showEditProfileSheet(context, session),
          ),
          const SizedBox(height: 7),
          MenuRow(icon: PhosphorIconsRegular.signOut, label: 'Sign out', sub: 'End this session', filled: false, onTap: () => confirmSignOut(context, session)),
          // Only when connected to a company server: SaaS users have no company to switch from.
          if (session.server != null) ...[
            const SizedBox(height: 7),
            MenuRow(
              icon: PhosphorIconsRegular.buildings,
              label: 'Switch company',
              sub: 'Connected to ${session.server!.firmName}. Signs out and clears this phone.',
              filled: false,
              onTap: () => confirmSwitchCompany(context, session),
            ),
          ],
          // masterAdmin is the platform owner: the backend refuses to delete it, so don't offer it there.
          if (user.role != 'masterAdmin') ...[
            const SizedBox(height: 7),
            MenuRow(
              icon: PhosphorIconsRegular.trash,
              label: user.role == 'firmAdmin' || user.role == 'service-center' ? 'Request account deletion' : 'Delete account',
              sub: 'Remove your data from SmartCare',
              filled: false,
              onTap: () => showDeleteAccountSheet(context, session),
            ),
          ],
        ],
      ),
    );
  }
}

String initialsOf(String name) {
  final parts = name.trim().split(RegExp(r'\s+'));
  if (parts.isEmpty || parts.first.isEmpty) return '?';
  if (parts.length == 1) return parts.first.substring(0, 1).toUpperCase();
  return (parts.first.substring(0, 1) + parts.last.substring(0, 1)).toUpperCase();
}
