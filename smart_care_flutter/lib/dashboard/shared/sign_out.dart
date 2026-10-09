import 'package:flutter/material.dart';

import '../../core/session.dart';
import '../../theme/app_theme.dart';

/// Signs the user out after confirming. If updates are still waiting in the
/// offline queue, say so first: signing out deletes them from the phone.
Future<void> confirmSignOut(BuildContext context, AppSession session) async {
  final waiting = session.queue.count;
  final ok = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      backgroundColor: AppColors.surface,
      title: Text(waiting > 0 ? 'Unsent updates will be lost' : 'Sign out?'),
      content: Text(
        waiting > 0
            ? '$waiting update${waiting == 1 ? ' is' : 's are'} saved on this phone but not sent to the server yet. Signing out deletes ${waiting == 1 ? 'it' : 'them'}. Reconnect and let them sync first, or sign out anyway.'
            : 'You will need to sign in again. Files saved by the app on this phone are removed.',
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: Text(waiting > 0 ? 'Stay signed in' : 'Cancel')),
        TextButton(
          onPressed: () => Navigator.of(ctx).pop(true),
          child: Text(waiting > 0 ? 'Sign out and discard' : 'Sign out', style: const TextStyle(color: AppColors.dangerText)),
        ),
      ],
    ),
  );
  if (ok == true) await session.logout();
}
