import 'package:flutter/material.dart';
import 'package:smartcare_mobile/theme/ph_icons.dart';
import 'package:provider/provider.dart';
import '../../models/enums.dart';
import '../../sheets/form_sheets.dart';
import '../../state/app_state.dart';
import '../../theme/app_theme.dart';
import '../../widgets/common.dart';

class ProfileScreen extends StatelessWidget {
  const ProfileScreen({super.key, this.showBack = true});
  final bool showBack;

  @override
  Widget build(BuildContext context) {
    final state = context.watch<AppState>();
    final me = state.me;

    return Scaffold(
      appBar: AppHeader(title: 'Profile', subtitle: '${me.name} · ${me.sub}', showBack: showBack),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 24),
        children: [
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
                  child: Text(me.initials, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w500, color: AppColors.accent400)),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(me.name, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w500)),
                      const SizedBox(height: 3),
                      Text(me.sub, style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5))),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          FactCard(rows: [
            FactRow(k: 'Role', v: state.role!.label),
            FactRow(k: 'Firm', v: state.role == AppRole.masterAdmin ? 'SmartCare' : 'Zoel India'),
            FactRow(k: 'Email', v: me.email),
            FactRow(k: 'Phone', v: '+91 98220 11001'),
          ]),
          const SizedBox(height: 18),
          MenuRow(
            icon: PhosphorIconsRegular.userGear,
            label: 'Edit profile',
            sub: 'Name, phone, area',
            onTap: () => showNewMemberSheet(context, title: 'Edit profile', subtitle: me.name, submitLabel: 'Save changes', onCreate: (n, p, r, a) => state.showToast('Profile updated')),
          ),
          const SizedBox(height: 9),
          MenuRow(icon: PhosphorIconsRegular.lockKey, label: 'Change password', sub: 'Send a reset link by email', onTap: () => state.showToast('Password reset link sent', icon: Icons.lock_outline)),
          const SizedBox(height: 9),
          MenuRow(icon: PhosphorIconsRegular.fingerprint, label: 'Face ID / fingerprint unlock', sub: 'Use biometrics to sign in', onTap: () => state.showToast('Biometric unlock enabled')),
          const SizedBox(height: 9),
          MenuRow(icon: PhosphorIconsRegular.bellRinging, label: 'Push notifications', sub: 'Status changes, challans, billing', onTap: () => state.showToast('Notification preferences saved')),
          const SizedBox(height: 9),
          MenuRow(icon: PhosphorIconsRegular.signOut, label: 'Sign out', sub: 'End this session', onTap: state.signOut),
        ],
      ),
    );
  }
}
