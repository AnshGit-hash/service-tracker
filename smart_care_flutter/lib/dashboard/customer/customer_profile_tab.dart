import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../shared/edit_profile_sheet.dart';

class CustomerProfileTab extends StatelessWidget {
  const CustomerProfileTab({super.key, this.showBack = false});
  final bool showBack;

  @override
  Widget build(BuildContext context) {
    final session = context.watch<AppSession>();
    final user = session.user!;

    return Scaffold(
      appBar: AppHeader(title: 'Profile', subtitle: user.name, showBack: showBack),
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
                  child: Text(_initials(user.name), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w500, color: AppColors.accent400)),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(user.name, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w500)),
                      const SizedBox(height: 3),
                      Text('Customer', style: TextStyle(fontSize: 11.5, color: AppColors.textMuted(0.5))),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          FactCard(rows: [
            FactRow(k: 'Email', v: user.email ?? '—'),
            FactRow(k: 'Phone', v: user.phone ?? '—'),
          ]),
          const SizedBox(height: 18),
          MenuRow(
            icon: PhosphorIconsRegular.userGear,
            label: 'Edit profile',
            sub: 'Name, email, phone, password',
            onTap: () => showEditProfileSheet(context, session),
          ),
          const SizedBox(height: 9),
          MenuRow(icon: PhosphorIconsRegular.signOut, label: 'Sign out', sub: 'End this session', onTap: session.logout),
        ],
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
