import 'package:flutter/material.dart';
import 'package:smart_care_flutter/theme/ph_icons.dart';
import '../theme/app_theme.dart';

/// Shared chrome for every bottom sheet: drag handle, title + subtitle,
/// close button, backdrop-tap-to-dismiss (handled by showModalBottomSheet).
///
/// A sheet that saves while it is open must not be closed meanwhile: it puts a
/// `PopScope(canPop: !saving)` around its child, and is opened with
/// [enableDrag] false because a drag closes a sheet without asking PopScope.
Future<T?> showScSheet<T>(BuildContext context, {required String title, String? subtitle, required Widget child, bool scrollable = true, bool enableDrag = true}) {
  return showModalBottomSheet<T>(
    context: context,
    isScrollControlled: true,
    enableDrag: enableDrag,
    backgroundColor: AppColors.surface,
    shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Radius.circular(AppRadius.lg))),
    builder: (context) {
      return Padding(
        padding: EdgeInsets.only(bottom: MediaQuery.of(context).viewInsets.bottom),
        child: SafeArea(
          top: false,
          child: ConstrainedBox(
            constraints: BoxConstraints(maxHeight: MediaQuery.of(context).size.height * 0.88),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const SizedBox(height: 10),
                Container(width: 36, height: 4, decoration: BoxDecoration(color: AppColors.neutral700, borderRadius: BorderRadius.circular(2))),
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 14, 12, 6),
                  child: Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(title, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w500)),
                            if (subtitle != null)
                              Padding(
                                padding: const EdgeInsets.only(top: 3),
                                child: Text(subtitle, style: TextStyle(fontSize: 12, color: AppColors.textMuted(0.55))),
                              ),
                          ],
                        ),
                      ),
                      IconButton(
                        onPressed: () => Navigator.of(context).maybePop(),
                        icon: const Icon(PhosphorIconsRegular.x, size: 20, color: AppColors.text),
                      ),
                    ],
                  ),
                ),
                Flexible(
                  child: scrollable
                      ? SingleChildScrollView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 22), child: child)
                      : Padding(padding: const EdgeInsets.fromLTRB(20, 4, 20, 22), child: child),
                ),
              ],
            ),
          ),
        ),
      );
    },
  );
}
