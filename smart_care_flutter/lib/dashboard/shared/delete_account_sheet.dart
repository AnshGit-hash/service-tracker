import 'package:flutter/material.dart';

import '../../core/helpers.dart';
import '../../core/session.dart';
import '../../theme/app_theme.dart';
import '../../theme/ph_icons.dart';
import '../../widgets/common.dart';
import '../../widgets/sheet_scaffold.dart';

/// Both stores require in-app account deletion. Customers, employees and engineers are erased on the
/// spot; a firm admin or service centre owns a whole firm's records, so for those it files a request
/// the SmartCare team completes (POST /api/profile/delete-account decides which, by role).
Future<void> showDeleteAccountSheet(BuildContext context, AppSession session) async {
  final user = session.user!;
  final isRequest = user.role == 'firmAdmin' || user.role == 'service-center';
  final password = TextEditingController();
  bool busy = false;

  await showScSheet(
    context,
    title: isRequest ? 'Request account deletion' : 'Delete account',
    subtitle: 'Enter your password to confirm',
    child: StatefulBuilder(builder: (context, setState) {
      Future<void> submit() async {
        if (password.text.isEmpty) {
          session.showToast('Enter your password to confirm.', error: true);
          return;
        }
        setState(() => busy = true);
        try {
          final res = await session.api.request('POST', '/api/profile/delete-account', body: {'password': password.text});
          final status = (res.data as Map)['status'];
          if (!context.mounted) return;
          Navigator.of(context).pop();
          if (status == 'deleted') {
            session.showToast('Your account has been deleted.');
            await session.logout();
          } else {
            session.showToast('Request received. The SmartCare team will contact you to complete it.');
          }
        } catch (e) {
          session.showToast(friendlyError(e), error: true);
          if (context.mounted) setState(() => busy = false);
        }
      }

      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          InfoBanner(
            icon: PhosphorIconsRegular.warning,
            color: AppColors.dangerText,
            text: isRequest
                ? 'This sends a request to the SmartCare team to close your account. Because it holds your firm\'s records, they will contact you before anything is removed.'
                : 'This permanently removes your name, email, phone and password from SmartCare and signs you out everywhere. Repair records a service centre already keeps about your past requests belong to that business and are not removed.',
          ),
          const SizedBox(height: 14),
          ScField(label: 'Password', controller: password, obscure: true),
          const SizedBox(height: 16),
          ScButton(
            label: busy ? 'Working…' : (isRequest ? 'Send deletion request' : 'Delete my account'),
            kind: ScButtonKind.danger,
            expand: true,
            onTap: busy ? null : submit,
          ),
        ],
      );
    }),
  );
  password.dispose();
}
